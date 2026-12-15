import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { generateKeyPairSync } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  TRUST_SPEC_VERSION,
  bootstrapRoot,
  fingerprintBytes,
  fingerprintFile,
  keyIdOfPublicKey,
  loadTrustDirectory,
  resolveLogPin,
  signMetadata,
  summarizeTrust,
  updateTrust,
  verifyRegistryFiles,
  verifyRoot,
  verifyRootUpdate,
  verifyTrustBundle,
} from '../src/core/trustroot.mjs';
import { generateKeyPair } from '../src/core/keys.mjs';
import { sha256Hex } from '../src/core/hash.mjs';

const FUTURE = '2028-01-01T00:00:00Z';

function keyEntry(pair) {
  return {
    keyid: keyIdOfPublicKey(pair.publicKeyBase64),
    key: { scheme: 'ed25519', keytype: 'ed25519', publicKey: pair.publicKeyBase64 },
  };
}

function signWith(meta, pairs) {
  let next = meta;
  for (const pair of pairs) next = signMetadata(next, pair.privatePem);
  return next;
}

function makeRoot({ version = 1, expires = FUTURE, rootKeys, targetsKeys, snapshotKeys, timestampKeys, threshold = 1 }) {
  const keys = {};
  for (const pair of [...rootKeys, ...targetsKeys, ...snapshotKeys, ...timestampKeys]) {
    const { keyid, key } = keyEntry(pair);
    keys[keyid] = key;
  }
  const ids = (pairs) => pairs.map((pair) => keyIdOfPublicKey(pair.publicKeyBase64));
  const signed = {
    _type: 'root',
    specVersion: TRUST_SPEC_VERSION,
    version,
    expires,
    consistentSnapshot: true,
    keys,
    roles: {
      root: { threshold, keyids: ids(rootKeys) },
      targets: { threshold: 1, keyids: ids(targetsKeys) },
      snapshot: { threshold: 1, keyids: ids(snapshotKeys) },
      timestamp: { threshold: 1, keyids: ids(timestampKeys) },
    },
  };
  return signWith({ signed, signatures: [] }, rootKeys);
}

async function makeTrustDir(dir, {
  rootVersion = 1,
  targetsVersion = 1,
  snapshotVersion = 1,
  timestampVersion = 1,
  rootExpires = FUTURE,
  targetsExpires = FUTURE,
  timestampExpires = FUTURE,
  threshold = 1,
  rootKeys = [],
  targetsKeys = [],
  snapshotKeys = [],
  timestampKeys = [],
  logEnvironment = 'staging',
  registryContent = '{"v":1,"approvers":[]}\n',
} = {}) {
  await mkdir(dir, { recursive: true });
  const root = makeRoot({ version: rootVersion, expires: rootExpires, rootKeys, targetsKeys, snapshotKeys, timestampKeys, threshold });
  const log = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const logPublicPem = log.publicKey.export({ type: 'spki', format: 'pem' });
  const logId = sha256Hex(log.publicKey.export({ type: 'spki', format: 'der' }));
  const prod = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const prodPublicPem = prod.publicKey.export({ type: 'spki', format: 'pem' });
  const prodId = sha256Hex(prod.publicKey.export({ type: 'spki', format: 'der' }));
  const registryPath = path.join(dir, '..', 'registry.json');
  await writeFile(registryPath, registryContent, 'utf8');
  const registryBytes = Buffer.from(registryContent, 'utf8');
  const targetsSigned = {
    _type: 'targets',
    specVersion: TRUST_SPEC_VERSION,
    version: targetsVersion,
    expires: targetsExpires,
    rekorLogs: [
      { logId, url: 'https://rekor.sigstage.dev', environment: logEnvironment, status: 'active', publicKey: logPublicPem, validFrom: '2026-01-01T00:00:00Z', validUntil: null },
      { logId: prodId, url: 'https://rekor.sigstore.dev', environment: 'production', status: 'active', publicKey: prodPublicPem, validFrom: '2026-01-01T00:00:00Z', validUntil: null },
      { logId: sha256Hex(Buffer.from('retired-log-key-placeholder')), url: 'https://rekor.example.test', environment: 'staging', status: 'retired', publicKey: generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' }), validFrom: '2025-01-01T00:00:00Z', validUntil: null },
    ],
    registries: {
      approvers: { path: 'registry.json', sha256: sha256Hex(registryBytes), size: registryBytes.byteLength },
    },
    policies: { approvals: { threshold: 2, roles: ['reviewer', 'maintainer'] } },
  };
  // The retired placeholder above is intentionally invalid; replace it with a real derived entry.
  const retired = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const retiredPem = retired.publicKey.export({ type: 'spki', format: 'pem' });
  const retiredId = sha256Hex(retired.publicKey.export({ type: 'spki', format: 'der' }));
  targetsSigned.rekorLogs[2] = {
    logId: retiredId,
    url: 'https://rekor.example.test',
    environment: 'staging',
    status: 'retired',
    publicKey: retiredPem,
    validFrom: '2025-01-01T00:00:00Z',
    validUntil: null,
  };
  const targets = signWith({ signed: targetsSigned, signatures: [] }, targetsKeys);
  const targetsBytes = Buffer.from(`${JSON.stringify(targets, null, 2)}\n`, 'utf8');
  const snapshotSigned = {
    _type: 'snapshot',
    specVersion: TRUST_SPEC_VERSION,
    version: snapshotVersion,
    expires: FUTURE,
    meta: {
      'targets.json': {
        version: targetsVersion,
        length: targetsBytes.byteLength,
        hashes: { sha256: sha256Hex(targetsBytes) },
      },
    },
  };
  const snapshot = signWith({ signed: snapshotSigned, signatures: [] }, snapshotKeys);
  const snapshotBytes = Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  const timestampSigned = {
    _type: 'timestamp',
    specVersion: TRUST_SPEC_VERSION,
    version: timestampVersion,
    expires: timestampExpires,
    meta: {
      'snapshot.json': {
        version: snapshotVersion,
        length: snapshotBytes.byteLength,
        hashes: { sha256: sha256Hex(snapshotBytes) },
      },
    },
  };
  const timestamp = signWith({ signed: timestampSigned, signatures: [] }, timestampKeys);
  const timestampBytes = Buffer.from(`${JSON.stringify(timestamp, null, 2)}\n`, 'utf8');
  const rootBytes = Buffer.from(`${JSON.stringify(root, null, 2)}\n`, 'utf8');
  await writeFile(path.join(dir, 'root.json'), rootBytes);
  await writeFile(path.join(dir, 'targets.json'), targetsBytes);
  await writeFile(path.join(dir, 'snapshot.json'), snapshotBytes);
  await writeFile(path.join(dir, 'timestamp.json'), timestampBytes);
  return { root, rootBytes, targets, targetsBytes, snapshot, snapshotBytes, timestamp, timestampBytes, logId, prodId, registryPath, logPublicPem };
}

function makeKeys() {
  return {
    rootKeys: [generateKeyPair()],
    targetsKeys: [generateKeyPair()],
    snapshotKeys: [generateKeyPair()],
    timestampKeys: [generateKeyPair()],
  };
}

test('trust metadata: sign, load and verify root/targets/snapshot/timestamp', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    await makeTrustDir(path.join(root, 'trust'), keys);
    const files = await loadTrustDirectory(path.join(root, 'trust'));
    const verified = verifyTrustBundle(files);
    assert.equal(verified.ok, true, JSON.stringify(verified.checks.filter((check) => !check.ok), null, 2));
    const summary = summarizeTrust(verified);
    assert.equal(summary.rootVersion, 1);
    assert.equal(summary.logs.length, 3);
    assert.equal(summary.logs[0].environment, 'staging');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust metadata: tampering with targets is detected', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    await makeTrustDir(path.join(root, 'trust'), keys);
    const targetsFile = path.join(root, 'trust', 'targets.json');
    const targets = JSON.parse(await readFile(targetsFile, 'utf8'));
    targets.signed.policies = { approvals: { threshold: 99 } };
    await writeFile(targetsFile, JSON.stringify(targets), 'utf8');
    const files = await loadTrustDirectory(path.join(root, 'trust'));
    const verified = verifyTrustBundle(files);
    assert.equal(verified.ok, false);
    assert.equal(verified.checks.some((check) => !check.ok && check.name.startsWith('trust:targets')), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust root: threshold signatures and expired root fail closed', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const first = generateKeyPair();
    const second = generateKeyPair();
    const targetsKeys = [generateKeyPair()];
    const snapshotKeys = [generateKeyPair()];
    const timestampKeys = [generateKeyPair()];
    const partial = makeRoot({
      rootKeys: [first, second],
      targetsKeys, snapshotKeys, timestampKeys,
      threshold: 2,
    });
    const oneSignature = { ...partial, signatures: partial.signatures.slice(0, 1) };
    assert.equal(verifyRoot(oneSignature).ok, false);
    assert.equal(verifyRoot(signWith(oneSignature, [second])).ok, true);
    // The key list must contain the second key; makeRoot includes both keys.
    const expired = makeRoot({ expires: '2020-01-01T00:00:00Z', rootKeys: [first], targetsKeys, snapshotKeys, timestampKeys, threshold: 1 });
    assert.equal(verifyRoot(expired).ok, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust update: bootstrap with fingerprint, cache, anti-rollback and offline mode', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    const trustDir = path.join(root, 'trust');
    const { rootBytes } = await makeTrustDir(trustDir, { ...keys, targetsVersion: 2, snapshotVersion: 2, timestampVersion: 2 });
    const expected = fingerprintBytes(rootBytes);

    await assert.rejects(
      updateTrust({ root, trustDir }),
      /bootstrap root/,
    );
    const boot = await bootstrapRoot({ root, rootFile: path.join('trust', 'root.json'), expectedFingerprint: expected });
    assert.equal(boot.ok, true);
    const updated = await updateTrust({ root, trustDir, expectedFingerprint: expected });
    assert.equal(updated.ok, true, JSON.stringify(updated.checks.filter((check) => !check.ok), null, 2));
    assert.equal(updated.targets.signed.version, 2);

    // Candidate rollback (v1) must fail against the cached v2 metadata.
    const { rootBytes: rootV1 } = await makeTrustDir(trustDir, { ...keys, targetsVersion: 1, snapshotVersion: 1, timestampVersion: 1 });
    // The root is still v1 and its bytes changed only in signature formatting;
    // re-freeze the expected fingerprint so the root check does not mask rollback.
    const rolled = await updateTrust({ root, trustDir, expectedFingerprint: fingerprintBytes(rootV1) });
    assert.equal(rolled.ok, false);
    assert.equal(rolled.checks.some((check) => check.name === 'trust:targets:rollback' && !check.ok), true);

    // Offline mode uses the cache (still v2) rather than the rolled-back files.
    const offline = await updateTrust({ root, trustDir, offline: true });
    assert.equal(offline.ok, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust bootstrap: wrong fingerprint is rejected', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    const { rootBytes } = await makeTrustDir(path.join(root, 'trust'), keys);
    const boot = await bootstrapRoot({
      root,
      rootFile: path.join('trust', 'root.json'),
      expectedFingerprint: fingerprintBytes(Buffer.from('wrong')),
    });
    assert.equal(boot.ok, false);
    assert.equal(boot.checks.find((check) => check.name === 'trust-root:fingerprint')?.ok, false);
    assert.equal(fingerprintBytes(rootBytes).startsWith('sha256:'), true);
    assert.equal((await fingerprintFile(path.join(root, 'trust', 'root.json'))).startsWith('sha256:'), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust pins: select by logID, environment and active/retired status', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    const made = await makeTrustDir(path.join(root, 'trust'), keys);
    const files = await loadTrustDirectory(path.join(root, 'trust'));
    const verified = verifyTrustBundle(files);
    assert.equal(verified.ok, true);
    const active = resolveLogPin(verified, { logId: made.logId, url: 'https://rekor.sigstage.dev', environment: 'staging' });
    assert.equal(active.ok, true, JSON.stringify(active.checks));
    const wrongEnv = resolveLogPin(verified, { logId: made.logId, environment: 'production' });
    assert.equal(wrongEnv.ok, false);
    const prodPin = resolveLogPin(verified, { logId: made.prodId, environment: 'production' });
    assert.equal(prodPin.ok, true, JSON.stringify(prodPin.checks));
    assert.equal(prodPin.pin.url, 'https://rekor.sigstore.dev');
    const retired = verified.targets.targets.rekorLogs.find((entry) => entry.status === 'retired');
    const retiredDefault = resolveLogPin(verified, { logId: retired.logId });
    assert.equal(retiredDefault.ok, false);
    const retiredAllowed = resolveLogPin(verified, { logId: retired.logId, allowRetired: true });
    assert.equal(retiredAllowed.ok, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust registries: pinned registry hash is enforced', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    await makeTrustDir(path.join(root, 'trust'), keys);
    const files = await loadTrustDirectory(path.join(root, 'trust'));
    const verified = verifyTrustBundle(files);
    const ok = await verifyRegistryFiles({ root, bundle: verified });
    assert.equal(ok.ok, true, JSON.stringify(ok.checks));
    await writeFile(path.join(root, 'registry.json'), '{"v":1,"approvers":["tampered"]}\n', 'utf8');
    const bad = await verifyRegistryFiles({ root, bundle: verified });
    assert.equal(bad.ok, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('trust root rotation: 2-of-3 cross-signing requires old and new thresholds', async () => {
  const oldKey = generateKeyPair();
  const newKeys = [generateKeyPair(), generateKeyPair(), generateKeyPair()];
  const targetsKeys = [generateKeyPair()];
  const snapshotKeys = [generateKeyPair()];
  const timestampKeys = [generateKeyPair()];
  const shared = { targetsKeys, snapshotKeys, timestampKeys };

  const oldRoot = makeRoot({ version: 1, rootKeys: [oldKey], ...shared, threshold: 1 });
  const newRootBase = makeRoot({ version: 2, rootKeys: newKeys, ...shared, threshold: 2 });
  const newRoot = signWith(newRootBase, [oldKey]);
  assert.equal(verifyRoot(newRoot).ok, true);
  assert.equal(verifyRootUpdate(newRoot, oldRoot).ok, true);

  // New-root threshold alone is not enough: an old-root signature is required.
  const withoutOld = newRootBase;
  assert.equal(verifyRoot(withoutOld).ok, true);
  assert.equal(verifyRootUpdate(withoutOld, oldRoot).ok, false);

  // Old-root signature alone is not enough: two new-root signatures are required.
  const oldKeyId = keyIdOfPublicKey(oldKey.publicKeyBase64);
  const oneNew = {
    ...newRootBase,
    signatures: [
      ...newRootBase.signatures.slice(0, 1),
      ...newRoot.signatures.filter((entry) => entry.keyid === oldKeyId),
    ],
  };
  assert.equal(verifyRoot(oneNew).ok, false);
  assert.equal(verifyRootUpdate(oneNew, oldRoot).ok, false);
});

test('trust update: cached root v1 accepts cross-signed v2 and rejects rollback', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-trust-'));
  try {
    const keys = makeKeys();
    const trustDir = path.join(root, 'trust');
    await makeTrustDir(trustDir, keys);
    const oldFp = await fingerprintFile(path.join(trustDir, 'root.json'));
    const first = await updateTrust({ root, trustDir, expectedFingerprint: oldFp });
    assert.equal(first.ok, true, JSON.stringify(first.checks.filter((check) => !check.ok), null, 2));
    const oldRootBytes = await readFile(path.join(trustDir, 'root.json'));

    const newRootKeys = [generateKeyPair(), generateKeyPair(), generateKeyPair()];
    let newRoot = makeRoot({
      version: 2,
      rootKeys: newRootKeys,
      targetsKeys: keys.targetsKeys,
      snapshotKeys: keys.snapshotKeys,
      timestampKeys: keys.timestampKeys,
      threshold: 2,
    });
    newRoot = signWith(newRoot, [keys.rootKeys[0]]);
    const newRootBytes = Buffer.from(`${JSON.stringify(newRoot, null, 2)}\n`, 'utf8');
    await writeFile(path.join(trustDir, 'root.json'), newRootBytes);
    const newFp = fingerprintBytes(newRootBytes);
    await writeFile(path.join(trustDir, 'root.fingerprint'), `${newFp}\n`, 'utf8');

    const rotated = await updateTrust({ root, trustDir, expectedFingerprint: newFp });
    assert.equal(rotated.ok, true, JSON.stringify(rotated.checks.filter((check) => !check.ok), null, 2));
    assert.equal(rotated.root.signed.version, 2);

    // Restoring the old root is a downgrade and must be rejected.
    await writeFile(path.join(trustDir, 'root.json'), oldRootBytes);
    const rolledBack = await updateTrust({ root, trustDir, expectedFingerprint: oldFp });
    assert.equal(rolledBack.ok, false);
    assert.equal(rolledBack.checks.some((check) => check.name === 'trust-root:rollback' && !check.ok), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
