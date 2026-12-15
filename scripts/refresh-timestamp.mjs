#!/usr/bin/env node
/**
 * Refresh trust/timestamp.json using the timestamp role key.
 *
 * The snapshot/targets/root metadata is verified before writing. Freshness is
 * capped by the root and snapshot expiry so a refreshed timestamp never
 * outlives the metadata it points at.
 *
 *   POD_TRUST_TIMESTAMP_KEY=... node scripts/refresh-timestamp.mjs \
 *     --key <timestamp.pem> --trust-dir trust --days 90 --min-remaining-days 45
 *
 * Exit 0 with "no refresh needed" when the current timestamp is fresh enough.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex } from '../src/core/hash.mjs';
import {
  TRUST_SPEC_VERSION,
  loadTrustDirectory,
  signMetadata,
  verifyTrustBundle,
} from '../src/core/trustroot.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}
function flag(name) { return args.includes(`--${name}`); }
function fail(message) {
  process.stderr.write(`refresh-timestamp: ${message}\n`);
  process.exit(1);
}

const trustDir = path.resolve(root, arg('trust-dir', 'trust'));
const keyFile = arg('key', process.env.POD_TRUST_TIMESTAMP_KEY_FILE || '');
const days = Number(arg('days', '90'));
const minRemainingDays = Number(arg('min-remaining-days', '45'));
const force = flag('force');
const dryRun = flag('dry-run');
const now = arg('now') ? new Date(arg('now')) : new Date();
if (!Number.isFinite(days) || days <= 0) fail('--days must be positive');
if (!Number.isFinite(minRemainingDays) || minRemainingDays < 0) fail('--min-remaining-days must be >= 0');
if (Number.isNaN(now.getTime())) fail('--now is not a valid date');

const files = await loadTrustDirectory(trustDir);
const current = files.timestamp.meta;
const currentExpiry = Date.parse(current?.signed?.expires ?? '');
if (!Number.isFinite(currentExpiry)) fail('current timestamp has no valid expires');
const remainingDays = (currentExpiry - now.getTime()) / 86400000;
if (!force && remainingDays > minRemainingDays) {
  process.stdout.write(
    `refresh-timestamp: no refresh needed (expires ${current.signed.expires}, ${remainingDays.toFixed(1)} days remaining > ${minRemainingDays})\n`,
  );
  process.exit(0);
}

if (!keyFile) fail('--key <timestamp.pem> or POD_TRUST_TIMESTAMP_KEY_FILE is required');
let privatePem;
try {
  privatePem = await readFile(path.resolve(root, keyFile), 'utf8');
} catch (error) {
  fail(`cannot read timestamp key: ${error instanceof Error ? error.message : String(error)}`);
}

const snapshotBytes = files.snapshot.bytes;
const snapshotVersion = files.snapshot.meta.signed.version;
const rootExpiry = Date.parse(files.root.meta.signed.expires);
const snapshotExpiry = Date.parse(files.snapshot.meta.signed.expires);
const rootCap = Number.isFinite(rootExpiry) ? rootExpiry : Number.POSITIVE_INFINITY;
const snapshotCap = Number.isFinite(snapshotExpiry) ? snapshotExpiry : Number.POSITIVE_INFINITY;
const desiredExpiry = now.getTime() + days * 86400000;
const expiresMs = Math.min(desiredExpiry, rootCap, snapshotCap);
if (expiresMs <= now.getTime()) {
  fail('cannot refresh: root/snapshot metadata has expired; rotate metadata first');
}

const signed = {
  _type: 'timestamp',
  specVersion: TRUST_SPEC_VERSION,
  version: current.signed.version + 1,
  expires: new Date(expiresMs).toISOString(),
  meta: {
    'snapshot.json': {
      version: snapshotVersion,
      length: snapshotBytes.byteLength,
      hashes: { sha256: sha256Hex(snapshotBytes) },
    },
  },
};
const nextTimestamp = signMetadata({ signed, signatures: [] }, privatePem);
const nextBytes = Buffer.from(`${JSON.stringify(nextTimestamp, null, 2)}\n`, 'utf8');
const candidate = {
  ...files,
  timestamp: { ...files.timestamp, meta: nextTimestamp, bytes: nextBytes },
};
const verified = verifyTrustBundle(candidate, { now });
if (!verified.ok) {
  const failed = verified.checks.filter((check) => !check.ok).map((check) => `${check.name}: ${check.detail}`);
  fail(`candidate metadata failed verification: ${failed.join('; ')}`);
}

if (!dryRun) await writeFile(path.join(trustDir, 'timestamp.json'), nextBytes);
process.stdout.write(
  `refresh-timestamp: ${dryRun ? 'would refresh' : 'refreshed'} timestamp v${current.signed.version} -> v${nextTimestamp.signed.version}, expires ${nextTimestamp.signed.expires}\n`,
);
