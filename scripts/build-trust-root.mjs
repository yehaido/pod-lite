#!/usr/bin/env node
/**
 * Build signed trust metadata for the repository (initial bootstrap or a
 * policy update). Private keys stay outside the repository.
 *
 *   node scripts/build-trust-root.mjs \
 *     --keys-dir ../.pod/trust-keys \
 *     --generate-keys \
 *     --out trust
 *
 * Existing keys are reused; --generate-keys only fills missing role keys.
 * The script reads `.pod/trust/rekor.json` for the staging Rekor pin and the
 * approver/witness registries for hashes, so run it after those exist.
 */
import { createPublicKey } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../src/core/hash.mjs';
import { exportPublicKey, generateKeyPair } from '../src/core/keys.mjs';
import { TRUST_SPEC_VERSION, fingerprintBytes, keyIdOfPublicKey, signMetadata } from '../src/core/trustroot.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}
function flag(name) { return args.includes(`--${name}`); }
function days(n) { return new Date(Date.now() + n * 86400000).toISOString(); }

const keysDir = path.resolve(root, arg('keys-dir', '../.pod/trust-keys'));
const outDir = path.resolve(root, arg('out', 'trust'));
const rootVersion = Number(arg('root-version', '1'));
const targetsVersion = Number(arg('targets-version', '1'));
const snapshotVersion = Number(arg('snapshot-version', '1'));
const timestampVersion = Number(arg('timestamp-version', '1'));
const generate = flag('generate-keys');
const reuseRoot = flag('reuse-root');
const productionUrl = arg('production-url', '');
const productionKeyHash = arg('production-pubkey-sha256', '');
const releaseEnvironment = arg('release-environment', 'staging');

async function fetchProductionLog(url) {
  const base = String(url).replace(/\/+$/, '');
  if (!base.startsWith('https://')) throw new Error('production-url must be https');
  const res = await fetch(`${base}/api/v1/log/publicKey`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`production Rekor publicKey -> HTTP ${res.status}`);
  const pem = await res.text();
  const fileSha = sha256Hex(Buffer.from(pem, 'utf8'));
  if (!productionKeyHash) throw new Error('--production-pubkey-sha256 is required to pin production');
  if (fileSha !== productionKeyHash) {
    throw new Error(`production key hash mismatch: ${fileSha} != ${productionKeyHash}`);
  }
  const logId = sha256Hex(createPublicKey(pem).export({ type: 'spki', format: 'der' }));
  return { url: base, logId, pem, fileSha };
}

async function loadKeys() {
  const roles = new Map();
  const entries = {};
  for (const role of ['root', 'targets', 'snapshot', 'timestamp']) {
    const file = path.join(keysDir, `${role}.pem`);
    let privatePem;
    try {
      privatePem = await readFile(file, 'utf8');
    } catch (error) {
      if (!(error && error.code === 'ENOENT') || !generate) {
        throw new Error(`missing ${role} key at ${file}; pass --generate-keys for a new bootstrap`);
      }
      await mkdir(keysDir, { recursive: true });
      const pair = generateKeyPair();
      await writeFile(file, pair.privatePem, { encoding: 'utf8', mode: 0o600 });
      await chmod(file, 0o600).catch(() => {});
      privatePem = pair.privatePem;
      process.stdout.write(`generated ${role} key ${file}\n`);
    }
    const publicKey = exportPublicKey(createPublicKey(privatePem));
    const keyid = keyIdOfPublicKey(publicKey);
    roles.set(role, { privatePem, publicKey, keyid });
    entries[keyid] = { scheme: 'ed25519', keytype: 'ed25519', publicKey };
  }
  return { roles, entries };
}

async function main() {
  const { roles, entries } = await loadKeys();

  const rekorPinFile = path.join(root, '.pod', 'trust', 'rekor.json');
  const rekor = JSON.parse(await readFile(rekorPinFile, 'utf8'));
  const staging = (rekor.pins ?? []).find((pin) => String(pin.url).includes('sigstage')) ?? (rekor.pins ?? [])[0];
  if (!staging?.logPublicKeyPem || !staging?.logID) throw new Error(`no staging Rekor pin in ${rekorPinFile}`);

  const registry = async (relPath) => {
    const bytes = await readFile(path.join(root, relPath));
    return { path: relPath, sha256: sha256Hex(bytes), size: bytes.byteLength };
  };

  const rolesBlock = {
    root: { threshold: 1, keyids: [roles.get('root').keyid] },
    targets: { threshold: 1, keyids: [roles.get('targets').keyid] },
    snapshot: { threshold: 1, keyids: [roles.get('snapshot').keyid] },
    timestamp: { threshold: 1, keyids: [roles.get('timestamp').keyid] },
  };
  let rootBytes;
  if (reuseRoot) {
    rootBytes = await readFile(path.join(outDir, 'root.json'));
  } else {
    const rootSigned = {
      _type: 'root',
      specVersion: TRUST_SPEC_VERSION,
      version: rootVersion,
      expires: arg('root-expires', days(365)),
      consistentSnapshot: true,
      keys: entries,
      roles: rolesBlock,
    };
    const rootMeta = signMetadata({ signed: rootSigned, signatures: [] }, roles.get('root').privatePem);
    rootBytes = Buffer.from(`${JSON.stringify(rootMeta, null, 2)}\n`, 'utf8');
  }

  const logs = [
    {
      logId: staging.logID,
      url: String(staging.url).replace(/\/+$/, ''),
      environment: 'staging',
      status: 'active',
      publicKey: staging.logPublicKeyPem,
      validFrom: staging.pinnedAt ?? new Date().toISOString(),
      validUntil: null,
    },
  ];
  if (productionUrl) {
    const production = await fetchProductionLog(productionUrl);
    logs.push({
      logId: production.logId,
      url: production.url,
      environment: 'production',
      status: 'active',
      publicKey: production.pem,
      validFrom: new Date().toISOString(),
      validUntil: null,
    });
    process.stdout.write(`production pin ${production.logId} (key file sha256 ${production.fileSha})\n`);
  }

  const targetsSigned = {
    _type: 'targets',
    specVersion: TRUST_SPEC_VERSION,
    version: targetsVersion,
    expires: arg('targets-expires', days(180)),
    rekorLogs: logs,
    registries: {
      approvers: await registry('.pod/approvers/registry.json'),
      witnesses: await registry('.pod/witnesses/registry.json'),
    },
    policies: {
      approvals: { threshold: 2, roles: ['reviewer', 'maintainer'], requireRole: 'maintainer' },
      witnesses: { threshold: 2 },
      release: { requireEnvironment: releaseEnvironment },
    },
  };
  const targetsMeta = signMetadata({ signed: targetsSigned, signatures: [] }, roles.get('targets').privatePem);
  const targetsBytes = Buffer.from(`${JSON.stringify(targetsMeta, null, 2)}\n`, 'utf8');

  const snapshotSigned = {
    _type: 'snapshot',
    specVersion: TRUST_SPEC_VERSION,
    version: snapshotVersion,
    expires: arg('snapshot-expires', days(180)),
    meta: {
      'targets.json': {
        version: targetsVersion,
        length: targetsBytes.byteLength,
        hashes: { sha256: sha256Hex(targetsBytes) },
      },
    },
  };
  const snapshotMeta = signMetadata({ signed: snapshotSigned, signatures: [] }, roles.get('snapshot').privatePem);
  const snapshotBytes = Buffer.from(`${JSON.stringify(snapshotMeta, null, 2)}\n`, 'utf8');

  const timestampSigned = {
    _type: 'timestamp',
    specVersion: TRUST_SPEC_VERSION,
    version: timestampVersion,
    expires: arg('timestamp-expires', days(90)),
    meta: {
      'snapshot.json': {
        version: snapshotVersion,
        length: snapshotBytes.byteLength,
        hashes: { sha256: sha256Hex(snapshotBytes) },
      },
    },
  };
  const timestampMeta = signMetadata({ signed: timestampSigned, signatures: [] }, roles.get('timestamp').privatePem);
  const timestampBytes = Buffer.from(`${JSON.stringify(timestampMeta, null, 2)}\n`, 'utf8');

  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, 'root.json'), rootBytes);
  await writeFile(path.join(outDir, 'targets.json'), targetsBytes);
  await writeFile(path.join(outDir, 'snapshot.json'), snapshotBytes);
  await writeFile(path.join(outDir, 'timestamp.json'), timestampBytes);
  const fingerprint = fingerprintBytes(rootBytes);
  await writeFile(path.join(outDir, 'root.fingerprint'), `${fingerprint}\n`, 'utf8');

  process.stdout.write(`trust metadata written to ${outDir}\n`);
  process.stdout.write(`  root fingerprint ${fingerprint}\n`);
  process.stdout.write(`  signing key IDs: ${[...roles.values()].map((entry) => entry.keyid).join(', ')}\n`);
  process.stdout.write(`  staging logID ${staging.logID}\n`);
}

main().catch((error) => {
  process.stderr.write(`build-trust-root: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
