import { createPublicKey } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256Hex } from './hash.mjs';
import { PodError, statePaths } from './manifest.mjs';
import { fetchLogPublicKey } from './rekor.mjs';

/**
 * Pinned Rekor log identities.
 *
 * A receipt can point at any Rekor URL; without an out-of-band trust root an
 * attacker could serve a forged log. `.pod/trust/rekor.json` pins the log
 * public key per URL (TOFU, reviewed and committed like a lockfile). This is a
 * pragmatic stand-in for shipping Sigstore's full TUF root; both bind the same
 * thing (logID -> log public key).
 */

export function trustPath(root) {
  return path.join(statePaths(root).base, 'trust', 'rekor.json');
}

export async function loadTrust(root) {
  try {
    const trust = JSON.parse(await readFile(trustPath(root), 'utf8'));
    return trust && typeof trust === 'object' && Array.isArray(trust.pins) ? trust : { v: 1, pins: [] };
  } catch (error) {
    if (error && error.code === 'ENOENT') return { v: 1, pins: [] };
    throw error;
  }
}

export async function saveTrust(root, trust) {
  const file = trustPath(root);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(trust, null, 2)}\n`, 'utf8');
  return file;
}

function normalizeUrl(url) {
  return String(url ?? '').replace(/\/+$/, '');
}

function keyInfo(publicKeyPem) {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  const logID = sha256Hex(der);
  return { logID, keyHash: logID.slice(0, 8) };
}

function upsertPin(trust, pin) {
  trust.v = 1;
  trust.pins = (trust.pins ?? []).filter((existing) => normalizeUrl(existing.url) !== normalizeUrl(pin.url));
  trust.pins.push(pin);
  trust.pins.sort((a, b) => normalizeUrl(a.url).localeCompare(normalizeUrl(b.url)));
  return trust;
}

export async function pinRekorLog({ root, url, fetchImpl = fetch, note = '' }) {
  const normalizedUrl = normalizeUrl(url);
  if (!normalizedUrl) throw new PodError('pod-lite trust: --url is required', 'EUSAGE');
  const logPublicKeyPem = await fetchLogPublicKey(normalizedUrl, fetchImpl);
  const { logID, keyHash } = keyInfo(logPublicKeyPem);
  const pin = {
    url: normalizedUrl,
    logID,
    keyHash,
    logPublicKeyPem,
    pinnedAt: new Date().toISOString(),
    note,
  };
  const trust = await loadTrust(root);
  upsertPin(trust, pin);
  const file = await saveTrust(root, trust);
  return { pin, trustPath: file };
}

export async function pinAnchorLog({ root, anchor, note = '' }) {
  if (!anchor?.logPublicKeyPem) {
    throw new PodError('anchor has no log public key; re-run "pod-lite anchor" to record it', 'EREKOR');
  }
  const normalizedUrl = normalizeUrl(anchor.rekorUrl);
  const { logID, keyHash } = keyInfo(anchor.logPublicKeyPem);
  const pin = {
    url: normalizedUrl,
    logID,
    keyHash,
    logPublicKeyPem: anchor.logPublicKeyPem,
    pinnedAt: new Date().toISOString(),
    note,
  };
  const trust = await loadTrust(root);
  upsertPin(trust, pin);
  const file = await saveTrust(root, trust);
  return { pin, trustPath: file };
}

export async function verifyPinnedLog({ anchor, trust }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail ?? '' });
  const url = normalizeUrl(anchor?.rekorUrl);
  const pins = (trust?.pins ?? []).filter((pin) => normalizeUrl(pin.url) === url);
  add('trust:pin', pins.length > 0, pins.length > 0 ? `${pins.length} pin(s) for ${url}` : `no trusted log pinned for ${url}`);
  const pin = pins[0] ?? null;
  if (!pin) return { ok: false, checks, pin: null };

  let recomputed = '';
  try {
    recomputed = keyInfo(pin.logPublicKeyPem).logID;
  } catch (error) {
    add('trust:key', false, error instanceof Error ? error.message : String(error));
  }
  if (recomputed) add('trust:key', recomputed === pin.logID, `pinned logID ${pin.logID.slice(0, 12)}`);
  add('trust:anchor-log-id', Boolean(anchor?.rekor?.logID) && String(anchor.rekor.logID).toLowerCase() === pin.logID,
    `${String(anchor?.rekor?.logID ?? '').slice(0, 12)} vs ${pin.logID.slice(0, 12)}`);
  add('trust:anchor-key', !anchor?.logKeySha256 || String(anchor.logKeySha256).toLowerCase() === pin.logID,
    anchor?.logKeySha256 ? String(anchor.logKeySha256).slice(0, 12) : 'anchor has no recorded log key');

  return { ok: checks.every((check) => check.ok), checks, pin };
}
