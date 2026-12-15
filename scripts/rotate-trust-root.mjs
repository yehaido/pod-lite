#!/usr/bin/env node
/**
 * Rotate the trust root (e.g. 1-of-1 -> 2-of-3) with cross-signing.
 *
 * The new root is signed by the old root threshold AND the new root threshold,
 * which is what verifyRootUpdate requires. Targets/snapshot/timestamp files are
 * copied unchanged: they are signed by the role keys, which the new root
 * preserves unless you rotate them separately.
 *
 *   node scripts/rotate-trust-root.mjs \
 *     --trust-dir trust \
 *     --out-dir /tmp/trust-next \
 *     --old-root-key ../.pod/trust-keys/root.pem \
 *     --new-root-key /secure/root-1.pem \
 *     --new-root-key /secure/root-2.pem \
 *     --new-root-key /secure/root-3.pem \
 *     --new-threshold 2
 *
 * Private keys are read only; never commit them. Rehearse with disposable keys
 * in a temporary directory before touching production metadata.
 */
import { createPublicKey } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportPublicKey } from '../src/core/keys.mjs';
import {
  fingerprintBytes,
  keyIdOfPublicKey,
  loadTrustDirectory,
  signMetadata,
  verifyRoot,
  verifyRootUpdate,
} from '../src/core/trustroot.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
function one(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}
function many(name) {
  const values = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === `--${name}` && args[i + 1] !== undefined) values.push(args[i + 1]);
  }
  return values;
}
function flag(name) { return args.includes(`--${name}`); }
function fail(message, checks = []) {
  process.stderr.write(`rotate-trust-root: ${message}\n`);
  for (const check of checks.filter((entry) => !entry.ok)) {
    process.stderr.write(`  FAIL ${check.name} — ${check.detail}\n`);
  }
  process.exit(1);
}
function days(n) { return new Date(Date.now() + n * 86400000).toISOString(); }

const trustDir = path.resolve(root, one('trust-dir', 'trust'));
const outDir = path.resolve(root, one('out-dir', trustDir));
const oldKeyFiles = many('old-root-key');
const newKeyFiles = many('new-root-key');
const newThreshold = Number(one('new-threshold', '2'));
const expiresDays = Number(one('expires-days', '365'));
const now = one('now') ? new Date(one('now')) : new Date();
const dryRun = flag('dry-run');

if (!Number.isInteger(newThreshold) || newThreshold < 1) fail('--new-threshold must be a positive integer');
if (oldKeyFiles.length === 0) fail('--old-root-key is required (repeat for an old threshold > 1)');
if (newKeyFiles.length < newThreshold) fail(`need at least ${newThreshold} --new-root-key values`);

async function loadKey(file) {
  const pem = await readFile(path.resolve(root, file), 'utf8');
  const publicKey = exportPublicKey(createPublicKey(pem));
  return {
    file,
    pem,
    publicKey,
    keyid: keyIdOfPublicKey(publicKey),
    entry: { scheme: 'ed25519', keytype: 'ed25519', publicKey },
  };
}

const files = await loadTrustDirectory(trustDir);
const oldRoot = files.root.meta;
const oldCheck = verifyRoot(oldRoot, { now });
if (!oldCheck.ok) fail('current root does not verify', oldCheck.checks);

const oldKeys = [];
for (const file of oldKeyFiles) {
  const key = await loadKey(file);
  if (!oldRoot.signed.roles.root.keyids.includes(key.keyid)) {
    fail(`old key ${file} (${key.keyid}) is not in the current root role`);
  }
  oldKeys.push(key);
}
const newKeys = [];
for (const file of newKeyFiles) {
  const key = await loadKey(file);
  if (newKeys.some((entry) => entry.keyid === key.keyid)) fail(`duplicate new root key ${file}`);
  newKeys.push(key);
}

const keys = {};
for (const [keyid, entry] of Object.entries(oldRoot.signed.keys)) {
  if (oldRoot.signed.roles.root.keyids.includes(keyid)) continue;
  keys[keyid] = entry;
}
for (const key of newKeys) keys[key.keyid] = key.entry;

const signed = {
  _type: 'root',
  specVersion: oldRoot.signed.specVersion,
  version: oldRoot.signed.version + 1,
  expires: one('expires', days(expiresDays)),
  consistentSnapshot: oldRoot.signed.consistentSnapshot ?? true,
  keys,
  roles: {
    ...oldRoot.signed.roles,
    root: { threshold: newThreshold, keyids: newKeys.map((key) => key.keyid) },
  },
};
let nextRoot = { signed, signatures: [] };
for (const key of oldKeys) nextRoot = signMetadata(nextRoot, key.pem);
for (const key of newKeys) nextRoot = signMetadata(nextRoot, key.pem);

const newCheck = verifyRoot(nextRoot, { now });
const updateCheck = verifyRootUpdate(nextRoot, oldRoot, { now });
if (!newCheck.ok || !updateCheck.ok) {
  fail('rotated root failed verification', [...newCheck.checks, ...updateCheck.checks]);
}

const rootBytes = Buffer.from(`${JSON.stringify(nextRoot, null, 2)}\n`, 'utf8');
const fingerprint = fingerprintBytes(rootBytes);
const oldFingerprint = fingerprintBytes(files.root.bytes);
if (dryRun) {
  process.stdout.write(`rotate-trust-root: dry run\n  root v${oldRoot.signed.version} -> v${nextRoot.signed.version}\n  old fingerprint ${oldFingerprint}\n  new fingerprint ${fingerprint}\n  new root role ${newThreshold}-of-${newKeys.length}\n`);
  process.exit(0);
}

await mkdir(outDir, { recursive: true });
if (path.resolve(outDir) !== path.resolve(trustDir)) {
  for (const name of ['targets.json', 'snapshot.json', 'timestamp.json']) {
    await copyFile(path.join(trustDir, name), path.join(outDir, name));
  }
}
await writeFile(path.join(outDir, 'root.json'), rootBytes);
await writeFile(path.join(outDir, `root.${nextRoot.signed.version}.json`), rootBytes);
await writeFile(path.join(outDir, 'root.fingerprint'), `${fingerprint}\n`, 'utf8');

process.stdout.write(`rotate-trust-root: root v${oldRoot.signed.version} -> v${nextRoot.signed.version}\n`);
process.stdout.write(`  old fingerprint ${oldFingerprint}\n`);
process.stdout.write(`  new fingerprint ${fingerprint}\n`);
process.stdout.write(`  new root role ${newThreshold}-of-${newKeys.length}: ${newKeys.map((key) => key.keyid.slice(0, 12) + '…').join(', ')}\n`);
process.stdout.write(`  signatures: ${nextRoot.signatures.length} (old threshold ${oldRoot.signed.roles.root.threshold}, new threshold ${newThreshold})\n`);
process.stdout.write(`  out dir ${outDir}\n`);
process.stdout.write('  targets/snapshot/timestamp copied unchanged; publish the new fingerprint out of band.\n');
