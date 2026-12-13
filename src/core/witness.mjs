import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256Text } from './hash.mjs';
import { exportPublicKey, fingerprintOf, importPrivateKey, signPayload, verifyPayload } from './keys.mjs';
import { PodError, statePaths } from './manifest.mjs';

/**
 * Witness co-signatures for a Rekor checkpoint.
 *
 * A transparency log checkpoint proves what the log claims; a witness proves
 * that an independent operator also saw it. PoD witness records are separate
 * from the anchor key: the witness key should live with someone who does not
 * operate the CI that produced the receipt. Requiring one or more witness
 * signatures is the practical defence against a split view from a single log.
 */

export function witnessesDir(root) {
  return path.join(statePaths(root).base, 'witnesses');
}

export function witnessRegistryPath(root) {
  return path.join(witnessesDir(root), 'registry.json');
}

export function witnessKeyPath(root, name) {
  return path.join(witnessesDir(root), `${name}.pem`);
}

export function witnessPath(root, manifestId) {
  return path.join(statePaths(root).base, 'anchors', `${String(manifestId).replace(/^pod:/, '').slice(0, 12)}.witness.json`);
}

export async function loadWitnessRegistry(root) {
  try {
    const registry = JSON.parse(await readFile(witnessRegistryPath(root), 'utf8'));
    return registry && typeof registry === 'object' && registry.witnesses ? registry : { v: 1, witnesses: {} };
  } catch (error) {
    if (error && error.code === 'ENOENT') return { v: 1, witnesses: {} };
    throw error;
  }
}

export async function saveWitnessRegistry(root, registry) {
  const file = witnessRegistryPath(root);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
}

const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/i;

export async function keygenWitness({ root, name, role = 'witness', force = false }) {
  if (!NAME_PATTERN.test(String(name ?? ''))) {
    throw new PodError('witness name must be 2-40 chars of letters, digits, "-" or "_"', 'EUSAGE');
  }
  const keyPath = witnessKeyPath(root, name);
  const registry = await loadWitnessRegistry(root);
  if (registry.witnesses[name] && !force) {
    throw new PodError(`witness "${name}" is already registered; use --force to rotate`, 'EEXIST');
  }
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  await mkdir(witnessesDir(root), { recursive: true });
  await writeFile(keyPath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { encoding: 'utf8', mode: 0o600 });
  await chmod(keyPath, 0o600).catch(() => {});
  registry.v = 1;
  registry.witnesses[name] = {
    publicKey,
    fingerprint: fingerprintOf(publicKey),
    role,
    createdAt: new Date().toISOString(),
  };
  await saveWitnessRegistry(root, registry);
  return { name, role, fingerprint: registry.witnesses[name].fingerprint, keyPath };
}

export async function loadWitnessRecord(root, manifestId) {
  try {
    return JSON.parse(await readFile(witnessPath(root, manifestId), 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

export function parseCheckpoint(checkpoint) {
  if (typeof checkpoint !== 'string' || checkpoint.trim() === '') {
    throw new PodError('anchor has no checkpoint to witness', 'EREKOR');
  }
  const body = checkpoint.split('\n\n')[0];
  const lines = body.split('\n');
  if (lines.length < 3) throw new PodError('malformed checkpoint', 'EREKOR');
  const rootHash = Buffer.from(lines[2], 'base64').toString('hex');
  return { origin: lines[0], treeSize: Number(lines[1]), rootHash };
}

export async function signWitness({ root, manifest, anchor, by, keyPath }) {
  if (!by) throw new PodError('pod-lite witness sign: --by <name> is required', 'EUSAGE');
  if (!anchor) throw new PodError('no Rekor anchor for this manifest; run "pod-lite anchor" first', 'ENOENT');
  const registry = await loadWitnessRegistry(root);
  const witness = registry.witnesses[by];
  if (!witness) {
    throw new PodError(`unknown witness "${by}"; run "pod-lite witness keygen --name ${by}" first`, 'EUSAGE');
  }
  const privatePem = await readFile(keyPath ? path.resolve(root, keyPath) : witnessKeyPath(root, by), 'utf8');
  const privateKey = importPrivateKey(privatePem);
  if (exportPublicKey(createPublicKey(privateKey)) !== witness.publicKey) {
    throw new PodError(`key for witness "${by}" does not match the registered public key`, 'EKEY');
  }

  const proof = anchor.rekor?.inclusionProof;
  if (!proof?.checkpoint) throw new PodError('anchor has no checkpoint', 'EREKOR');
  const parsed = parseCheckpoint(proof.checkpoint);
  if (parsed.rootHash !== String(proof.rootHash).toLowerCase() || parsed.treeSize !== Number(proof.treeSize)) {
    throw new PodError('checkpoint does not match the anchor inclusion proof', 'EREKOR');
  }

  const checkpointSha256 = sha256Text(proof.checkpoint);
  const payload = {
    v: 1,
    type: 'pod-witness',
    anchorUuid: anchor.rekor.uuid,
    rekorUrl: anchor.rekorUrl,
    logID: String(anchor.rekor.logID ?? ''),
    origin: parsed.origin,
    treeSize: parsed.treeSize,
    rootHash: parsed.rootHash,
    checkpointSha256,
    by,
    role: witness.role,
    at: new Date().toISOString(),
  };
  const signature = signPayload(privateKey, payload);

  const record = (await loadWitnessRecord(root, manifest.id)) ?? {
    v: 1,
    type: 'pod-witness',
    anchorUuid: anchor.rekor.uuid,
    rekorUrl: anchor.rekorUrl,
    logID: String(anchor.rekor.logID ?? ''),
    origin: parsed.origin,
    treeSize: parsed.treeSize,
    rootHash: parsed.rootHash,
    checkpointSha256,
    witnesses: [],
  };
  for (const field of ['anchorUuid', 'rekorUrl', 'logID', 'origin', 'treeSize', 'rootHash', 'checkpointSha256']) {
    if (record[field] !== payload[field]) {
      throw new PodError(`existing witness file does not match this anchor (${field})`, 'EWITNESS');
    }
  }
  record.witnesses = record.witnesses.filter((entry) => entry.payload?.by !== by);
  record.witnesses.push({ payload, publicKey: witness.publicKey, signature });
  record.updatedAt = new Date().toISOString();
  const file = witnessPath(root, manifest.id);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return { record, witnessPath: file, entry: { payload, publicKey: witness.publicKey, signature } };
}

export async function verifyWitnesses({ root, manifest, anchor, record, threshold = 1 }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail ?? '' });
  const registry = await loadWitnessRegistry(root);
  const proof = anchor?.rekor?.inclusionProof;
  const expected = proof?.checkpoint ? parseCheckpoint(proof.checkpoint) : null;
  const expectedCheckpointSha256 = proof?.checkpoint ? sha256Text(proof.checkpoint) : null;

  add('witness:format', record?.v === 1 && Array.isArray(record?.witnesses), `v${record?.v ?? '?'}`);
  add('witness:anchor',
    Boolean(expected)
      && record?.anchorUuid === anchor?.rekor?.uuid
      && record?.rekorUrl === anchor?.rekorUrl
      && record?.logID === String(anchor?.rekor?.logID ?? '')
      && record?.origin === expected?.origin
      && record?.treeSize === expected?.treeSize
      && record?.rootHash === expected?.rootHash
      && record?.checkpointSha256 === expectedCheckpointSha256,
    expected ? `${expected.origin} size ${expected.treeSize}` : 'anchor has no checkpoint');

  const witnesses = new Set();
  for (const [index, entry] of (record?.witnesses ?? []).entries()) {
    const payload = entry?.payload ?? {};
    const registered = registry.witnesses?.[payload.by];
    const registryOk = Boolean(registered)
      && registered.publicKey === entry.publicKey
      && registered.role === payload.role;
    const bindingOk = payload.anchorUuid === record?.anchorUuid
      && payload.rekorUrl === record?.rekorUrl
      && payload.logID === record?.logID
      && payload.origin === record?.origin
      && payload.treeSize === record?.treeSize
      && payload.rootHash === record?.rootHash
      && payload.checkpointSha256 === record?.checkpointSha256;
    const signatureOk = verifyPayload(entry?.publicKey, payload, entry?.signature);
    const itemOk = registryOk && bindingOk && signatureOk;
    add(`witness:entry:${index + 1}`, itemOk,
      `${payload.by ?? '?'} ${signatureOk ? 'sig ok' : 'SIG BAD'}${registryOk ? '' : ' / registry mismatch'}${bindingOk ? '' : ' / binding mismatch'}`);
    if (itemOk) witnesses.add(payload.by);
  }

  const distinct = witnesses.size;
  add('witness:threshold', distinct >= Number(threshold),
    `${distinct}/${Number(threshold)} distinct witnesses`);

  return {
    ok: checks.every((check) => check.ok),
    checks,
    summary: {
      threshold: Number(threshold),
      distinctWitnesses: distinct,
      witnesses: [...witnesses],
      origin: expected?.origin ?? null,
      treeSize: expected?.treeSize ?? null,
      rootHash: expected?.rootHash ?? null,
    },
  };
}
