import { createPublicKey } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { canonicalize } from './canonical.mjs';
import { sha256Hex } from './hash.mjs';
import {
  exportPublicKey,
  importPrivateKey,
  importPublicKey,
  signPayload,
  verifyPayload,
} from './keys.mjs';
import { PodError, statePaths } from './manifest.mjs';

/**
 * Signed trust metadata (TUF-inspired, intentionally not a full TUF client).
 *
 * Roles:
 *   root      -> rotates keys / defines role thresholds
 *   targets   -> Rekor log pins, registry hashes, approval/witness policy
 *   snapshot  -> hashes the current targets metadata
 *   timestamp -> hashes/versions the current snapshot (freshness / anti-freeze)
 *
 * Signatures are Ed25519 over canonical JSON of `signed` (the `signatures`
 * array is excluded). The metadata files are normally committed under `trust/`
 * in the repository; the transport is not trusted, only the signatures are.
 */

export const TRUST_SPEC_VERSION = '1.0';
export const TRUST_FILE_NAMES = ['root', 'targets', 'snapshot', 'timestamp'];

const ROLE_NAMES = ['root', 'targets', 'snapshot', 'timestamp'];
const MAX_METADATA_BYTES = 4 * 1024 * 1024;

function addCheck(checks, name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: detail ?? '' });
}

function parseTime(value, label) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new PodError(`trust metadata: invalid ${label} timestamp "${value}"`, 'ETRUST');
  return new Date(time);
}

function ensureObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PodError(`trust metadata: ${label} must be an object`, 'ETRUST');
  }
  return value;
}

function ensureInt(value, label) {
  if (!Number.isInteger(value) || value < 1) throw new PodError(`trust metadata: ${label} must be a positive integer`, 'ETRUST');
  return value;
}

function normalizeFingerprint(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return '';
  const hex = raw.startsWith('sha256:') ? raw.slice(7) : raw;
  if (!/^[a-f0-9]{64}$/.test(hex)) throw new PodError('trust fingerprint must be sha256:<64 hex>', 'EUSAGE');
  return `sha256:${hex}`;
}

export function fingerprintBytes(bytes) {
  return `sha256:${sha256Hex(bytes)}`;
}

export async function fingerprintFile(file) {
  return fingerprintBytes(await readFile(file));
}

export function keyIdOfPublicKey(publicKeyBase64) {
  return sha256Hex(canonicalize({
    keytype: 'ed25519',
    scheme: 'ed25519',
    publicKey: publicKeyBase64,
  }));
}

function publicKeyFromEntry(entry) {
  ensureObject(entry, 'key entry');
  if (entry.scheme !== 'ed25519' || entry.keytype !== 'ed25519') {
    throw new PodError('trust metadata: only ed25519 keys are supported', 'ETRUST');
  }
  if (typeof entry.publicKey !== 'string' || !entry.publicKey) {
    throw new PodError('trust metadata: key entry has no publicKey', 'ETRUST');
  }
  // Parse now so malformed key material fails at metadata verification time.
  importPublicKey(entry.publicKey);
  return entry.publicKey;
}

/**
 * Append/replace this key's signature over the metadata's `signed` object.
 * Returns a new metadata object; the input is not mutated.
 */
export function signMetadata(meta, privatePem) {
  const signed = ensureObject(meta?.signed, 'signed');
  const privateKey = importPrivateKey(privatePem);
  const publicKeyBase64 = exportPublicKey(createPublicKey(privateKey));
  const keyid = keyIdOfPublicKey(publicKeyBase64);
  const signature = signPayload(privateKey, signed);
  const signatures = (Array.isArray(meta.signatures) ? meta.signatures : [])
    .filter((entry) => entry && entry.keyid !== keyid);
  signatures.push({ keyid, sig: signature });
  return { ...meta, signatures };
}

/**
 * Verify metadata signatures against a role definition.
 * Returns the number of distinct valid signatures (deduplicated by keyid).
 */
export function countValidMetadataSignatures(meta, role, keys) {
  const roleKeyIds = new Set(role.keyids ?? []);
  const seen = new Set();
  let valid = 0;
  for (const signature of Array.isArray(meta?.signatures) ? meta.signatures : []) {
    if (!signature || typeof signature.keyid !== 'string' || typeof signature.sig !== 'string') continue;
    if (seen.has(signature.keyid) || !roleKeyIds.has(signature.keyid)) continue;
    const key = keys[signature.keyid];
    if (!key) continue;
    let publicKey;
    try {
      publicKey = publicKeyFromEntry(key);
    } catch {
      continue;
    }
    if (verifyPayload(publicKey, meta.signed, signature.sig)) {
      seen.add(signature.keyid);
      valid += 1;
    }
  }
  return valid;
}

function validateRole(rootMeta, roleName, checks) {
  const role = rootMeta?.signed?.roles?.[roleName];
  const keys = rootMeta?.signed?.keys ?? {};
  try {
    ensureObject(role, `role ${roleName}`);
    const threshold = ensureInt(role.threshold, `role ${roleName} threshold`);
    if (!Array.isArray(role.keyids) || role.keyids.length === 0) throw new PodError(`trust metadata: role ${roleName} has no keyids`, 'ETRUST');
    if (threshold > role.keyids.length) throw new PodError(`trust metadata: role ${roleName} threshold exceeds keyids`, 'ETRUST');
    for (const keyid of role.keyids) {
      if (!keys[keyid]) throw new PodError(`trust metadata: role ${roleName} references unknown key ${keyid}`, 'ETRUST');
      const publicKey = publicKeyFromEntry(keys[keyid]);
      if (keyIdOfPublicKey(publicKey) !== keyid) {
        throw new PodError(`trust metadata: role ${roleName} key ${keyid} does not match its public key`, 'ETRUST');
      }
    }
    addCheck(checks, `trust-root:role:${roleName}`, true, `threshold ${threshold}/${role.keyids.length}`);
    return { role, keys };
  } catch (error) {
    addCheck(checks, `trust-root:role:${roleName}`, false, error instanceof Error ? error.message : String(error));
    return null;
  }
}

function verifyRoleSignature(meta, roleName, rootMeta, checks) {
  const normalized = validateRole(rootMeta, roleName, checks);
  if (!normalized) return false;
  const { role, keys } = normalized;
  const count = countValidMetadataSignatures(meta, role, keys);
  const ok = count >= role.threshold;
  addCheck(checks, `trust:${roleName}:signatures`, ok, `${count}/${role.threshold} valid distinct signature(s)`);
  return ok;
}

export function verifyRoot(rootMeta, { now = new Date() } = {}) {
  const checks = [];
  let ok = true;
  const signed = rootMeta?.signed;
  try {
    ensureObject(signed, 'root signed');
    addCheck(checks, 'trust-root:type', signed._type === 'root' && signed.specVersion === TRUST_SPEC_VERSION,
      `${signed._type ?? '?'} spec ${signed.specVersion ?? '?'}`);
    if (signed._type !== 'root' || signed.specVersion !== TRUST_SPEC_VERSION) ok = false;
    ensureInt(signed.version, 'root version');
    addCheck(checks, 'trust-root:version', true, `v${signed.version}`);
    const expires = parseTime(signed.expires, 'root expires');
    const notExpired = expires.getTime() > now.getTime();
    addCheck(checks, 'trust-root:expiry', notExpired, `${signed.expires} (now ${now.toISOString()})`);
    if (!notExpired) ok = false;
    ensureObject(signed.keys, 'root keys');
    const keyCount = Object.keys(signed.keys).length;
    addCheck(checks, 'trust-root:keys', keyCount > 0, `${keyCount} key(s)`);
    if (keyCount === 0) ok = false;
    for (const roleName of ROLE_NAMES) {
      if (!validateRole(rootMeta, roleName, checks)) ok = false;
    }
    // A root is self-signed by its own root threshold.
    if (!verifyRoleSignature(rootMeta, 'root', rootMeta, checks)) ok = false;
  } catch (error) {
    ok = false;
    addCheck(checks, 'trust-root:format', false, error instanceof Error ? error.message : String(error));
  }
  return { ok: ok && checks.every((check) => check.ok), checks, signed: signed ?? null };
}

function verifyExpiringMetadata(meta, type, rootMeta, roleName, { now = new Date() } = {}) {
  const checks = [];
  let ok = true;
  const signed = meta?.signed;
  try {
    ensureObject(signed, `${type} signed`);
    addCheck(checks, `trust:${type}:type`, signed._type === type && signed.specVersion === TRUST_SPEC_VERSION,
      `${signed._type ?? '?'} spec ${signed.specVersion ?? '?'}`);
    if (signed._type !== type || signed.specVersion !== TRUST_SPEC_VERSION) ok = false;
    ensureInt(signed.version, `${type} version`);
    addCheck(checks, `trust:${type}:version`, true, `v${signed.version}`);
    const expires = parseTime(signed.expires, `${type} expires`);
    const notExpired = expires.getTime() > now.getTime();
    addCheck(checks, `trust:${type}:expiry`, notExpired, `${signed.expires} (now ${now.toISOString()})`);
    if (!notExpired) ok = false;
    if (!verifyRoleSignature(meta, roleName, rootMeta, checks)) ok = false;
  } catch (error) {
    ok = false;
    addCheck(checks, `trust:${type}:format`, false, error instanceof Error ? error.message : String(error));
  }
  return { ok: ok && checks.every((check) => check.ok), checks, signed: signed ?? null };
}

function parseHttpsUrl(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PodError(`trust metadata: ${label} is not a URL`, 'ETRUST');
  }
  if (url.protocol !== 'https:') throw new PodError(`trust metadata: ${label} must use https`, 'ETRUST');
  return url.toString().replace(/\/+$/, '');
}

export function validateTargets(targetsMeta, { now = new Date() } = {}) {
  const signed = targetsMeta?.signed;
  ensureObject(signed, 'targets signed');
  ensureInt(signed.version, 'targets version');
  if (!Array.isArray(signed.rekorLogs) || signed.rekorLogs.length === 0) {
    throw new PodError('trust metadata: targets.rekorLogs must be a non-empty array', 'ETRUST');
  }
  const seen = new Set();
  const logs = signed.rekorLogs.map((entry, index) => {
    ensureObject(entry, `rekorLogs[${index}]`);
    const logId = String(entry.logId ?? '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(logId)) throw new PodError(`trust metadata: rekorLogs[${index}].logId must be 64 hex chars`, 'ETRUST');
    if (seen.has(logId)) throw new PodError(`trust metadata: duplicate rekor log ${logId}`, 'ETRUST');
    seen.add(logId);
    const url = parseHttpsUrl(entry.url, `rekorLogs[${index}].url`);
    if (!['staging', 'production'].includes(entry.environment)) {
      throw new PodError(`trust metadata: rekorLogs[${index}].environment must be staging or production`, 'ETRUST');
    }
    if (!['active', 'retired'].includes(entry.status)) {
      throw new PodError(`trust metadata: rekorLogs[${index}].status must be active or retired`, 'ETRUST');
    }
    if (typeof entry.publicKey !== 'string' || !entry.publicKey) {
      throw new PodError(`trust metadata: rekorLogs[${index}].publicKey is required`, 'ETRUST');
    }
    const publicKey = createPublicKey(entry.publicKey);
    const der = publicKey.export({ type: 'spki', format: 'der' });
    const computed = sha256Hex(der);
    if (computed !== logId) {
      throw new PodError(`trust metadata: rekorLogs[${index}] logId does not match its public key`, 'ETRUST');
    }
    const validFrom = entry.validFrom ? parseTime(entry.validFrom, `rekorLogs[${index}].validFrom`) : null;
    const validUntil = entry.validUntil ? parseTime(entry.validUntil, `rekorLogs[${index}].validUntil`) : null;
    if (validFrom && validUntil && validUntil.getTime() < validFrom.getTime()) {
      throw new PodError(`trust metadata: rekorLogs[${index}] validUntil precedes validFrom`, 'ETRUST');
    }
    return {
      ...entry,
      logId,
      url,
      publicKey,
      validFrom: validFrom?.toISOString() ?? null,
      validUntil: validUntil?.toISOString() ?? null,
    };
  });
  if (!logs.some((entry) => entry.status === 'active')) {
    throw new PodError('trust metadata: targets has no active Rekor log', 'ETRUST');
  }
  const registries = {};
  if (signed.registries !== undefined) {
    ensureObject(signed.registries, 'targets registries');
    for (const [name, entry] of Object.entries(signed.registries)) {
      ensureObject(entry, `registries.${name}`);
      if (typeof entry.path !== 'string' || !entry.path) throw new PodError(`trust metadata: registries.${name}.path is required`, 'ETRUST');
      if (!/^[a-f0-9]{64}$/.test(String(entry.sha256 ?? ''))) throw new PodError(`trust metadata: registries.${name}.sha256 is invalid`, 'ETRUST');
      if (!Number.isInteger(entry.size) || entry.size < 0) throw new PodError(`trust metadata: registries.${name}.size is invalid`, 'ETRUST');
      registries[name] = { path: entry.path, sha256: String(entry.sha256).toLowerCase(), size: entry.size };
    }
  }
  const policies = signed.policies === undefined ? {} : ensureObject(signed.policies, 'targets policies');
  for (const [name, policy] of Object.entries(policies)) {
    ensureObject(policy, `policies.${name}`);
  }
  return { ...signed, rekorLogs: logs, registries, policies };
}

function verifyTargetsMeta(targetsMeta, rootMeta, options = {}) {
  const result = verifyExpiringMetadata(targetsMeta, 'targets', rootMeta, 'targets', options);
  if (result.ok) {
    try {
      const parsed = validateTargets(targetsMeta, options);
      addCheck(result.checks, 'trust:targets:content', true,
        `${parsed.rekorLogs.length} log pin(s), ${Object.keys(parsed.registries).length} registry hash(es)`);
      return { ...result, targets: parsed };
    } catch (error) {
      addCheck(result.checks, 'trust:targets:content', false, error instanceof Error ? error.message : String(error));
      result.ok = false;
    }
  }
  return { ...result, targets: null };
}

function verifySnapshotMeta(snapshotMeta, rootMeta, options = {}) {
  const result = verifyExpiringMetadata(snapshotMeta, 'snapshot', rootMeta, 'snapshot', options);
  if (result.ok) {
    try {
      const meta = ensureObject(snapshotMeta.signed.meta, 'snapshot meta');
      const targets = ensureObject(meta['targets.json'], 'snapshot targets entry');
      ensureInt(targets.version, 'snapshot targets version');
      if (!Number.isInteger(targets.length) || targets.length < 0) throw new PodError('trust metadata: snapshot targets length is invalid', 'ETRUST');
      if (!/^[a-f0-9]{64}$/.test(String(targets.hashes?.sha256 ?? ''))) throw new PodError('trust metadata: snapshot targets sha256 is invalid', 'ETRUST');
      addCheck(result.checks, 'trust:snapshot:targets', true, `v${targets.version}`);
    } catch (error) {
      addCheck(result.checks, 'trust:snapshot:targets', false, error instanceof Error ? error.message : String(error));
      result.ok = false;
    }
  }
  return result;
}

function verifyTimestampMeta(timestampMeta, rootMeta, options = {}) {
  const result = verifyExpiringMetadata(timestampMeta, 'timestamp', rootMeta, 'timestamp', options);
  if (result.ok) {
    try {
      const meta = ensureObject(timestampMeta.signed.meta, 'timestamp meta');
      const snapshot = ensureObject(meta['snapshot.json'], 'timestamp snapshot entry');
      ensureInt(snapshot.version, 'timestamp snapshot version');
      if (!Number.isInteger(snapshot.length) || snapshot.length < 0) throw new PodError('trust metadata: timestamp snapshot length is invalid', 'ETRUST');
      if (!/^[a-f0-9]{64}$/.test(String(snapshot.hashes?.sha256 ?? ''))) throw new PodError('trust metadata: timestamp snapshot sha256 is invalid', 'ETRUST');
      addCheck(result.checks, 'trust:timestamp:snapshot', true, `v${snapshot.version}`);
    } catch (error) {
      addCheck(result.checks, 'trust:timestamp:snapshot', false, error instanceof Error ? error.message : String(error));
      result.ok = false;
    }
  }
  return result;
}

function checkHashBinding(checks, name, bytes, expected) {
  try {
    const actualSha = sha256Hex(bytes);
    const length = bytes.byteLength;
    const ok = actualSha === expected.hashes.sha256 && length === expected.length;
    addCheck(checks, name, ok, `${actualSha.slice(0, 12)} vs ${String(expected.hashes.sha256).slice(0, 12)} · ${length}/${expected.length} bytes`);
    return ok;
  } catch (error) {
    addCheck(checks, name, false, error instanceof Error ? error.message : String(error));
    return false;
  }
}

export async function loadTrustDirectory(dir) {
  const files = {};
  for (const name of TRUST_FILE_NAMES) {
    const file = path.join(dir, `${name}.json`);
    let bytes;
    try {
      bytes = await readFile(file);
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        throw new PodError(`trust metadata: missing ${file}`, 'ENOENT');
      }
      throw error;
    }
    if (bytes.byteLength > MAX_METADATA_BYTES) throw new PodError(`trust metadata: ${file} is too large`, 'ETRUST');
    let meta;
    try {
      meta = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new PodError(`trust metadata: ${file} is not valid JSON`, 'EJSON');
    }
    files[name] = { meta, bytes, file };
  }
  return files;
}

export function verifyTrustBundle(files, { now = new Date() } = {}) {
  const checks = [];
  let ok = true;
  const rootResult = verifyRoot(files.root.meta, { now });
  checks.push(...rootResult.checks);
  if (!rootResult.ok || !rootResult.signed) {
    return { ok: false, checks, root: null, targets: null, snapshot: null, timestamp: null };
  }
  const targetsResult = verifyTargetsMeta(files.targets.meta, files.root.meta, { now });
  checks.push(...targetsResult.checks);
  const snapshotResult = verifySnapshotMeta(files.snapshot.meta, files.root.meta, { now });
  checks.push(...snapshotResult.checks);
  const timestampResult = verifyTimestampMeta(files.timestamp.meta, files.root.meta, { now });
  checks.push(...timestampResult.checks);

  let bindingOk = true;
  try {
    const snapshotEntry = files.snapshot.meta.signed.meta['targets.json'];
    bindingOk = checkHashBinding(checks, 'trust:binding:targets', files.targets.bytes, snapshotEntry) && bindingOk;
    const timestampEntry = files.timestamp.meta.signed.meta['snapshot.json'];
    bindingOk = checkHashBinding(checks, 'trust:binding:snapshot', files.snapshot.bytes, timestampEntry) && bindingOk;
    const versionsOk = snapshotEntry.version === files.targets.meta.signed.version
      && timestampEntry.version === files.snapshot.meta.signed.version;
    addCheck(checks, 'trust:binding:versions', versionsOk,
      `targets v${files.targets.meta.signed.version}, snapshot v${files.snapshot.meta.signed.version}, timestamp v${files.timestamp.meta.signed.version}`);
    bindingOk = bindingOk && versionsOk;
  } catch (error) {
    bindingOk = false;
    addCheck(checks, 'trust:binding', false, error instanceof Error ? error.message : String(error));
  }

  ok = rootResult.ok && targetsResult.ok && snapshotResult.ok && timestampResult.ok && bindingOk;
  return {
    ok,
    checks,
    root: { ...files.root, ...rootResult },
    targets: { ...files.targets, ...targetsResult },
    snapshot: { ...files.snapshot, ...snapshotResult },
    timestamp: { ...files.timestamp, ...timestampResult },
  };
}

export function trustCacheDir(root) {
  return path.join(statePaths(root).base, 'trust', 'cache');
}

export async function loadTrustCache(root, { cacheDir } = {}) {
  const dir = cacheDir ? path.resolve(cacheDir) : trustCacheDir(root);
  try {
    return await loadTrustDirectory(dir);
  } catch (error) {
    if (error instanceof PodError && error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function loadCachedRoot(root, { cacheDir } = {}) {
  const dir = cacheDir ? path.resolve(cacheDir) : trustCacheDir(root);
  const file = path.join(dir, 'root.json');
  try {
    const bytes = await readFile(file);
    const meta = JSON.parse(bytes.toString('utf8'));
    return { meta, bytes, file };
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) throw new PodError('trust cache: root.json is not valid JSON', 'EJSON');
    throw error;
  }
}

export async function saveTrustCache(root, files, { cacheDir } = {}) {
  const dir = cacheDir ? path.resolve(cacheDir) : trustCacheDir(root);
  await mkdir(dir, { recursive: true });
  for (const name of TRUST_FILE_NAMES) {
    await writeFile(path.join(dir, `${name}.json`), files[name].bytes);
  }
  return dir;
}

function checkExpectedFingerprint(bytes, expectedFingerprint, checks, name = 'trust-root:fingerprint') {
  if (!expectedFingerprint) return true;
  const expected = normalizeFingerprint(expectedFingerprint);
  const actual = fingerprintBytes(bytes);
  const ok = actual === expected;
  addCheck(checks, name, ok, `${actual} vs ${expected}`);
  return ok;
}

/**
 * Import a root for the first time. The expected fingerprint must be obtained
 * out of band (docs, release notes, maintainer message) — never from the same
 * fetched file.
 */
export async function bootstrapRoot({
  root = process.cwd(),
  rootFile,
  expectedFingerprint,
  cacheDir,
} = {}) {
  if (!rootFile) throw new PodError('trust bootstrap: --root <root.json> is required', 'EUSAGE');
  if (!expectedFingerprint) throw new PodError('trust bootstrap: --fingerprint <sha256:...> is required', 'EUSAGE');
  const bytes = await readFile(path.resolve(root, rootFile));
  if (bytes.byteLength > MAX_METADATA_BYTES) throw new PodError('trust bootstrap: root file is too large', 'ETRUST');
  let meta;
  try {
    meta = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new PodError('trust bootstrap: root file is not valid JSON', 'EJSON');
  }
  const checks = [];
  const fingerprintOk = checkExpectedFingerprint(bytes, expectedFingerprint, checks);
  const rootResult = verifyRoot(meta);
  checks.push(...rootResult.checks);
  const ok = fingerprintOk && rootResult.ok;
  if (!ok) {
    return { ok, checks, fingerprint: fingerprintBytes(bytes), root: meta };
  }
  const dir = cacheDir ? path.resolve(cacheDir) : trustCacheDir(root);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'root.json'), bytes);
  return { ok: true, checks, fingerprint: fingerprintBytes(bytes), root: meta, cacheDir: dir };
}

export function verifyRootUpdate(newRootMeta, trustedRootMeta, { now = new Date() } = {}) {
  const checks = [];
  const trustedVersion = trustedRootMeta?.signed?.version;
  const newVersion = newRootMeta?.signed?.version;
  const versionOk = Number.isInteger(newVersion) && Number.isInteger(trustedVersion) && newVersion > trustedVersion;
  addCheck(checks, 'trust-root:update-version', versionOk, `v${trustedVersion ?? '?'} -> v${newVersion ?? '?'}`);
  const newResult = verifyRoot(newRootMeta, { now });
  checks.push(...newResult.checks);
  const oldRole = trustedRootMeta?.signed?.roles?.root;
  const oldKeys = trustedRootMeta?.signed?.keys ?? {};
  const oldOk = oldRole ? countValidMetadataSignatures(newRootMeta, oldRole, oldKeys) >= oldRole.threshold : false;
  addCheck(checks, 'trust-root:update-old-signatures', oldOk,
    oldRole ? `${countValidMetadataSignatures(newRootMeta, oldRole, oldKeys)}/${oldRole.threshold} old-root signature(s)` : 'no trusted root role');
  return { ok: versionOk && newResult.ok && oldOk, checks };
}

/**
 * Load, verify and cache the trust metadata. Staging-friendly: `offline` uses
 * the cache; otherwise the committed `trust/` files are the candidate set.
 * A clean checkout can bootstrap from `expectedFingerprint` (the published
 * root fingerprint) and then verify the bundle in the same call.
 */
export async function updateTrust({
  root = process.cwd(),
  trustDir = 'trust',
  cacheDir,
  expectedFingerprint,
  offline = false,
  now = new Date(),
} = {}) {
  const checks = [];
  const dir = path.resolve(root, trustDir);
  let cachedRoot = await loadCachedRoot(root, { cacheDir });

  if (!cachedRoot) {
    if (!expectedFingerprint) {
      throw new PodError('trust: no bootstrap root; run "pod-lite trust bootstrap --root trust/root.json --fingerprint <sha256:...>"', 'ETRUST');
    }
    const boot = await bootstrapRoot({
      root,
      rootFile: path.join(dir, 'root.json'),
      expectedFingerprint,
      cacheDir,
    });
    checks.push(...boot.checks);
    if (!boot.ok) return { ok: false, checks, root: null, targets: null, snapshot: null, timestamp: null };
    cachedRoot = await loadCachedRoot(root, { cacheDir });
    if (!cachedRoot) throw new PodError('trust: bootstrap did not create a cached root', 'ETRUST');
  }

  const trusted = await loadTrustCache(root, { cacheDir });

  const candidate = offline ? trusted : await loadTrustDirectory(dir);
  if (!candidate) throw new PodError('trust: offline mode needs a complete cached trust bundle', 'ETRUST');

  // Root: self-signature + optional rotation from cached root.
  const rootResult = verifyRoot(candidate.root.meta, { now });
  checks.push(...rootResult.checks);
  const cachedVersion = cachedRoot.meta?.signed?.version;
  const candidateVersion = candidate.root.meta?.signed?.version;
  const rootVersionOk = candidateVersion >= cachedVersion;
  addCheck(checks, 'trust-root:rollback', rootVersionOk, `cached v${cachedVersion}, candidate v${candidateVersion}`);
  let rootUpdateOk = true;
  if (candidateVersion > cachedVersion) {
    const update = verifyRootUpdate(candidate.root.meta, cachedRoot.meta, { now });
    checks.push(...update.checks);
    rootUpdateOk = update.ok;
  } else {
    const fingerprintOk = checkExpectedFingerprint(candidate.root.bytes, expectedFingerprint, checks, 'trust-root:fingerprint');
    rootUpdateOk = fingerprintOk;
  }
  if (!rootResult.ok || !rootVersionOk || !rootUpdateOk) {
    return { ok: false, checks, root: rootResult, targets: null, snapshot: null, timestamp: null };
  }

  const verified = verifyTrustBundle(candidate, { now });
  checks.push(...verified.checks);
  if (!verified.ok) return { ...verified, ok: false, checks };

  const rollbackChecks = [];
  for (const name of ['targets', 'snapshot', 'timestamp']) {
    const cached = trusted?.[name]?.meta?.signed?.version;
    const current = candidate[name].meta?.signed?.version;
    const ok = cached === undefined || (Number.isInteger(cached) && Number.isInteger(current) && current >= cached);
    addCheck(rollbackChecks, `trust:${name}:rollback`, ok, `cached v${cached ?? 'none'}, candidate v${current}`);
  }
  checks.push(...rollbackChecks);
  if (rollbackChecks.some((check) => !check.ok)) {
    return { ...verified, ok: false, checks };
  }

  const cachePath = await saveTrustCache(root, candidate, { cacheDir });
  return {
    ok: true,
    checks,
    cacheDir: cachePath,
    root: { ...verified.root, version: candidateVersion },
    targets: verified.targets,
    snapshot: verified.snapshot,
    timestamp: verified.timestamp,
  };
}

export function summarizeTrust(bundle) {
  if (!bundle?.root?.signed) return null;
  const root = bundle.root.signed;
  const targets = bundle.targets?.signed ?? bundle.targets?.targets ?? null;
  return {
    specVersion: root.specVersion,
    rootVersion: root.version,
    rootExpires: root.expires,
    targetsVersion: targets?.version ?? null,
    targetsExpires: targets?.expires ?? null,
    snapshotVersion: bundle.snapshot?.signed?.version ?? null,
    timestampVersion: bundle.timestamp?.signed?.version ?? null,
    timestampExpires: bundle.timestamp?.signed?.expires ?? null,
    logs: targets?.rekorLogs?.map((log) => ({
      logId: log.logId,
      url: log.url,
      environment: log.environment,
      status: log.status,
      fingerprint: log.fingerprint ?? `sha256:${log.logId}`,
    })) ?? [],
  };
}

/**
 * Select a Rekor pin from verified targets by logID. Environment and URL (when
 * provided) must match. New anchors require an active pin; historical receipts
 * may pass `allowRetired: true`.
 */
export function resolveLogPin(bundle, {
  logId = '',
  url,
  environment,
  allowRetired = false,
  now = new Date(),
} = {}) {
  const checks = [];
  const logs = bundle?.targets?.targets?.rekorLogs ?? [];
  const normalizedId = String(logId ?? '').toLowerCase();
  const pin = logs.find((entry) => entry.logId === normalizedId) ?? null;
  addCheck(checks, 'trust:log:known', Boolean(pin), pin ? `${pin.environment} ${pin.url}` : `unknown logID ${normalizedId || '(missing)'}`);
  if (!pin) return { ok: false, checks, pin: null };
  if (environment) {
    const ok = pin.environment === environment;
    addCheck(checks, 'trust:log:environment', ok, `${pin.environment} vs required ${environment}`);
  }
  if (url) {
    const ok = String(url).replace(/\/+$/, '') === pin.url;
    addCheck(checks, 'trust:log:url', ok, `${pin.url} vs anchor URL ${String(url).replace(/\/+$/, '')}`);
  }
  if (!allowRetired) {
    const ok = pin.status === 'active';
    addCheck(checks, 'trust:log:active', ok, `status ${pin.status}`);
  }
  const validFrom = pin.validFrom ? Date.parse(pin.validFrom) : null;
  const validUntil = pin.validUntil ? Date.parse(pin.validUntil) : null;
  const within = (!validFrom || validFrom <= now.getTime()) && (!validUntil || validUntil >= now.getTime());
  addCheck(checks, 'trust:log:validity', within,
    `${pin.validFrom ?? 'always'} .. ${pin.validUntil ?? 'no end'}`);
  return { ok: checks.every((check) => check.ok), checks, pin };
}

export function legacyTrustFromBundle(bundle) {
  const logs = bundle?.targets?.targets?.rekorLogs ?? [];
  return {
    v: 1,
    pins: logs.map((log) => ({
      url: log.url,
      logID: log.logId,
      keyHash: log.logId.slice(0, 8),
      logPublicKeyPem: log.publicKey,
      pinnedAt: new Date().toISOString(),
      note: `trust metadata root v${bundle.root?.signed?.version ?? '?'} targets v${bundle.targets?.signed?.version ?? '?'}`,
    })),
  };
}

/**
 * Check the committed approver/witness registries against hashes pinned in
 * targets metadata. Returns checks; a missing registry entry is skipped.
 */
export async function verifyRegistryFiles({ root, bundle }) {
  const checks = [];
  const registries = bundle?.targets?.targets?.registries ?? {};
  for (const [name, entry] of Object.entries(registries)) {
    const file = path.resolve(root, entry.path);
    try {
      const bytes = await readFile(file);
      const sha = sha256Hex(bytes);
      const ok = sha === entry.sha256 && bytes.byteLength === entry.size;
      addCheck(checks, `trust:registry:${name}`, ok,
        `${sha.slice(0, 12)} ${bytes.byteLength}b vs ${entry.sha256.slice(0, 12)} ${entry.size}b`);
    } catch (error) {
      addCheck(checks, `trust:registry:${name}`, false,
        error instanceof Error ? error.message : String(error));
    }
  }
  return { ok: checks.every((check) => check.ok), checks };
}

/**
 * Build a candidate targets file body (unsigned) from a policy object. Mostly
 * useful for operators and tests; signing is separate.
 */
export function makeTargetsSigned(version, expires, { rekorLogs, registries = {}, policies = {} }) {
  return {
    _type: 'targets',
    specVersion: TRUST_SPEC_VERSION,
    version,
    expires,
    rekorLogs,
    registries,
    policies,
  };
}

export function makeSnapshotSigned(version, expires, targetsBytes) {
  return {
    _type: 'snapshot',
    specVersion: TRUST_SPEC_VERSION,
    version,
    expires,
    meta: {
      'targets.json': {
        version: 0, // caller sets the targets version
        length: targetsBytes.byteLength,
        hashes: { sha256: sha256Hex(targetsBytes) },
      },
    },
  };
}

export function makeTimestampSigned(version, expires, snapshotBytes) {
  return {
    _type: 'timestamp',
    specVersion: TRUST_SPEC_VERSION,
    version,
    expires,
    meta: {
      'snapshot.json': {
        version: 0, // caller sets the snapshot version
        length: snapshotBytes.byteLength,
        hashes: { sha256: sha256Hex(snapshotBytes) },
      },
    },
  };
}
