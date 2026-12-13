import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256Canonical, sha256Hex, sha256Text } from './hash.mjs';
import { exportPublicKey, fingerprintOf, importPrivateKey, signPayload, verifyPayload } from './keys.mjs';
import { PodError, readConfig, statePaths } from './manifest.mjs';

/**
 * Multi-signature approval chains.
 *
 * A receipt is sealed first, then humans approve it one by one. Every approval
 * signs a payload that binds the manifest file hash, its position in the chain
 * and the previous approval's signature, so entries cannot be reordered,
 * inserted, or transplanted onto a different receipt. Policies (threshold and
 * required roles) come from .pod/config.json and are snapshotted into the chain.
 */

export function approversDir(root) {
  return path.join(statePaths(root).base, 'approvers');
}

export function approverRegistryPath(root) {
  return path.join(approversDir(root), 'registry.json');
}

export function approverKeyPath(root, name) {
  return path.join(approversDir(root), `${name}.pem`);
}

export function approvalChainPath(root, manifestId) {
  return path.join(statePaths(root).base, 'approvals', `${String(manifestId).replace(/^pod:/, '').slice(0, 12)}.json`);
}

export async function loadApproverRegistry(root) {
  try {
    const registry = JSON.parse(await readFile(approverRegistryPath(root), 'utf8'));
    return registry && typeof registry === 'object' && registry.approvers ? registry : { v: 1, approvers: {} };
  } catch (error) {
    if (error && error.code === 'ENOENT') return { v: 1, approvers: {} };
    throw error;
  }
}

export async function saveApproverRegistry(root, registry) {
  const file = approverRegistryPath(root);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
}

const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/i;

/**
 * Generate an approver key pair and register its public key + role.
 * The private key stays in .pod/approvers/<name>.pem and must never be shared.
 */
export async function keygenApprover({ root, name, role = 'reviewer', force = false }) {
  if (!NAME_PATTERN.test(String(name ?? ''))) {
    throw new PodError('approver name must be 2-40 chars of letters, digits, "-" or "_"', 'EUSAGE');
  }
  const keyPath = approverKeyPath(root, name);
  const registry = await loadApproverRegistry(root);
  if (registry.approvers[name] && !force) {
    throw new PodError(`approver "${name}" is already registered; use --force to rotate`, 'EEXIST');
  }
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  await mkdir(approversDir(root), { recursive: true });
  await writeFile(keyPath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { encoding: 'utf8', mode: 0o600 });
  await chmod(keyPath, 0o600).catch(() => {});
  registry.v = 1;
  registry.approvers[name] = {
    publicKey,
    fingerprint: fingerprintOf(publicKey),
    role,
    createdAt: new Date().toISOString(),
  };
  await saveApproverRegistry(root, registry);
  return { name, role, fingerprint: registry.approvers[name].fingerprint, keyPath };
}

export async function loadApprovalChain(root, manifestId) {
  try {
    return JSON.parse(await readFile(approvalChainPath(root, manifestId), 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function saveApprovalChain(root, manifestId, chain) {
  const file = approvalChainPath(root, manifestId);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(chain, null, 2)}\n`, 'utf8');
  return file;
}

export async function createApproval({ root, manifestPath, manifest, by, action, scope = 'merge', note = '', keyPath }) {
  if (!by) throw new PodError('pod-lite approve: --by <name> is required', 'EUSAGE');
  if (!action || String(action).trim() === '') throw new PodError('pod-lite approve: --action <text> is required', 'EUSAGE');
  const config = await readConfig(root);
  const manifestBytes = await readFile(path.resolve(manifestPath));
  const registry = await loadApproverRegistry(root);
  const approver = registry.approvers[by];
  if (!approver) {
    throw new PodError(`unknown approver "${by}"; run "pod-lite keygen --name ${by} --role <role>" first`, 'EUSAGE');
  }
  const privatePem = await readFile(keyPath ? path.resolve(root, keyPath) : approverKeyPath(root, by), 'utf8');
  const privateKey = importPrivateKey(privatePem);
  const publicKey = exportPublicKey(createPublicKey(privateKey));
  if (publicKey !== approver.publicKey) {
    throw new PodError(`key for "${by}" does not match the registered public key`, 'EKEY');
  }

  const chain = (await loadApprovalChain(root, manifest.id)) ?? {
    v: 1,
    manifestId: manifest.id,
    manifestFileSha256: sha256Hex(manifestBytes),
    policy: normalizePolicy(config.approvalPolicy),
    createdAt: new Date().toISOString(),
    approvals: [],
  };
  if (chain.manifestId !== manifest.id || chain.manifestFileSha256 !== sha256Hex(manifestBytes)) {
    throw new PodError('existing approval chain belongs to a different manifest or manifest bytes changed', 'EAPPROVAL');
  }

  const previous = chain.approvals.at(-1) ?? null;
  const payload = {
    v: 1,
    manifestId: manifest.id,
    manifestFileSha256: chain.manifestFileSha256,
    index: chain.approvals.length,
    prev: previous ? sha256Text(previous.signature) : null,
    policySha256: sha256Canonical(chain.policy),
    by,
    role: approver.role,
    action: String(action),
    scope: String(scope),
    note: String(note ?? ''),
    at: new Date().toISOString(),
  };
  const signature = signPayload(privateKey, payload);
  chain.approvals.push({ payload, publicKey: approver.publicKey, signature });
  chain.updatedAt = new Date().toISOString();
  const chainPath = await saveApprovalChain(root, manifest.id, chain);
  return { chain, chainPath, entry: { payload, publicKey: approver.publicKey, signature }, approver };
}

export async function verifyApprovalChain({ root, manifestPath, manifest, chain }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail ?? '' });
  const registry = await loadApproverRegistry(root);
  const manifestBytes = await readFile(path.resolve(manifestPath));
  const manifestFileSha256 = sha256Hex(manifestBytes);
  const policy = normalizePolicy(chain?.policy);

  add('approvals:format', chain?.v === 1 && Array.isArray(chain?.approvals), `v${chain?.v ?? '?'}`);
  add('approvals:manifest', chain?.manifestId === manifest.id && chain?.manifestFileSha256 === manifestFileSha256,
    `${String(chain?.manifestId ?? '').slice(0, 20)}…`);

  let previousSignature = null;
  let chainOk = true;
  const roles = new Set();
  const approvers = new Set();
  for (const [index, entry] of (chain?.approvals ?? []).entries()) {
    const payload = entry?.payload ?? {};
    const expectedPrev = previousSignature ? sha256Text(previousSignature) : null;
    const sigOk = verifyPayload(entry?.publicKey, payload, entry?.signature);
    const registryEntry = registry.approvers?.[payload.by];
    const registryOk = Boolean(registryEntry)
      && registryEntry.publicKey === entry.publicKey
      && registryEntry.role === payload.role;
    const expectedPolicyHash = sha256Canonical(chain.policy);
    const linksOk = payload.index === index
      && payload.prev === expectedPrev
      && payload.policySha256 === expectedPolicyHash
      && payload.manifestId === chain.manifestId
      && payload.manifestFileSha256 === chain.manifestFileSha256;
    const itemOk = sigOk && registryOk && linksOk;
    if (!itemOk) chainOk = false;
    add(`approvals:entry:${index + 1}`, itemOk,
      `${payload.by ?? '?'} (${payload.role ?? '?'}) ${sigOk ? 'sig ok' : 'SIG BAD'}${registryOk ? '' : ' / registry mismatch'}${linksOk ? '' : ' / chain link broken'}`);
    if (sigOk && linksOk) {
      approvers.add(payload.by);
      roles.add(payload.role);
    }
    previousSignature = entry?.signature ?? null;
  }

  const threshold = policy.threshold;
  const distinct = approvers.size;
  const rolesAllowed = policy.roles.length === 0 || [...roles].every((role) => policy.roles.includes(role));
  const missingRoles = policy.requireRoles.filter((role) => !roles.has(role));
  const thresholdOk = chainOk && distinct >= threshold;
  add('approvals:chain', chainOk, `${chain?.approvals?.length ?? 0} entries linked`);
  add('approvals:threshold', thresholdOk, `${distinct}/${threshold} distinct approvers`);
  add('approvals:roles', chainOk && rolesAllowed && missingRoles.length === 0,
    missingRoles.length > 0 ? `missing roles: ${missingRoles.join(', ')}` : `roles: ${[...roles].join(', ') || 'none'}`);

  const ok = checks.every((check) => check.ok);
  return {
    ok,
    checks,
    summary: {
      policy,
      approvals: chain?.approvals?.length ?? 0,
      distinctApprovers: distinct,
      approvers: [...approvers],
      roles: [...roles],
      missingRoles,
      satisfied: ok,
    },
  };
}

function normalizePolicy(policy) {
  const source = policy && typeof policy === 'object' ? policy : {};
  const threshold = Number.isInteger(source.threshold) && source.threshold > 0 ? source.threshold : 1;
  const roles = Array.isArray(source.roles) ? source.roles.filter((role) => typeof role === 'string') : [];
  const requireRoles = Array.isArray(source.requireRoles) ? source.requireRoles.filter((role) => typeof role === 'string') : [];
  return { threshold, roles, requireRoles };
}
