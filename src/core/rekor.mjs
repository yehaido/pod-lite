import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
} from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sha256Hex } from './hash.mjs';
import { canonicalize } from './canonical.mjs';
import { PodError, statePaths } from './manifest.mjs';

/**
 * Rekor transparency-log anchoring for PoD receipts.
 *
 * Rekor's `hashedrekord` entry stores an artifact digest plus a detached
 * signature and public key. The server verifies the signature against that
 * digest, so PoD attaches an independent ECDSA P-256 "anchor key" (kept apart
 * from the receipt identity key) that signs the exact manifest file bytes.
 * The resulting log entry is a public, append-only timestamped commitment to
 * the receipt's hash.
 */

export const REKOR_URLS = {
  production: 'https://rekor.sigstore.dev',
  staging: 'https://rekor.sigstage.dev',
};

export function defaultRekorUrl() {
  return process.env.POD_REKOR_URL || REKOR_URLS.production;
}

export function anchorKeyPath(root, keyPath) {
  return keyPath ? path.resolve(root, keyPath) : path.join(statePaths(root).base, 'keys', 'rekor-anchor.pem');
}

export function anchorPath(root, manifestId) {
  return path.join(statePaths(root).base, 'anchors', `${String(manifestId).replace(/^pod:/, '').slice(0, 12)}.json`);
}

export async function ensureAnchorKey(root, keyPath) {
  const file = anchorKeyPath(root, keyPath);
  let privateKey = null;
  try {
    privateKey = createPrivateKey(await readFile(file, 'utf8'));
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }
  if (!privateKey) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { encoding: 'utf8', mode: 0o600 });
    await chmod(file, 0o600).catch(() => {});
    privateKey = pair.privateKey;
  }
  const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });
  return { privateKey, publicPem, fingerprint: fingerprintPem(publicPem), keyPath: file };
}

export function fingerprintPem(publicPem) {
  const der = createPublicKey(publicPem).export({ type: 'spki', format: 'der' });
  return `ecdsa-p256:${sha256Hex(der).slice(0, 16)}`;
}

export function buildHashedRekordProposal(manifestBytes, privateKey) {
  const digest = sha256Hex(manifestBytes);
  const signature = cryptoSign('sha256', manifestBytes, privateKey);
  const publicPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });
  return {
    apiVersion: '0.0.1',
    kind: 'hashedrekord',
    spec: {
      data: { hash: { algorithm: 'sha256', value: digest } },
      signature: {
        content: signature.toString('base64'),
        publicKey: { content: Buffer.from(publicPem, 'utf8').toString('base64') },
      },
    },
  };
}

async function postEntry(url, proposal, fetchImpl = fetch) {
  const endpoint = `${url.replace(/\/$/, '')}/api/v1/log/entries`;
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(proposal),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new PodError(`could not reach Rekor at ${url}: ${causeMessage(error)}`, 'EREKOR');
  }
  const text = await response.text();
  if (!response.ok) {
    throw new PodError(`Rekor rejected the entry (${response.status}): ${extractRekorMessage(text)}`, 'EREKOR');
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new PodError('Rekor returned a non-JSON response', 'EREKOR');
  }
  const uuid = Object.keys(payload)[0];
  if (!uuid || !payload[uuid]) throw new PodError('Rekor response contains no log entry', 'EREKOR');
  return { uuid, entry: payload[uuid] };
}

export async function anchorManifest({ root, manifestPath, manifest, url = defaultRekorUrl(), keyPath, dryRun = false, fetchImpl }) {
  const manifestBytes = await readFile(path.resolve(manifestPath));
  const manifestFileSha256 = sha256Hex(manifestBytes);
  const key = await ensureAnchorKey(root, keyPath);
  const proposal = buildHashedRekordProposal(manifestBytes, key.privateKey);

  if (dryRun) {
    return { proposal, anchor: null, anchorPath: anchorPath(root, manifest.id), manifestFileSha256 };
  }

  // Fetch the log's public key before uploading: SET and checkpoint
  // verification both need it, and a failed upload should leave no orphan.
  const logPublicKeyPem = await fetchLogPublicKey(url, fetchImpl);
  const logKeySha256 = sha256Hex(createPublicKey(logPublicKeyPem).export({ type: 'spki', format: 'der' }));

  let posted;
  try {
    posted = await postEntry(url, proposal, fetchImpl);
  } catch (error) {
    // Keep the signed proposal so it can be submitted manually or retried.
    const proposalPath = path.join(statePaths(root).base, 'anchors', `${manifest.id.slice(4, 16)}.proposal.json`);
    await mkdir(path.dirname(proposalPath), { recursive: true });
    await writeFile(proposalPath, `${JSON.stringify(proposal, null, 2)}\n`, 'utf8');
    if (error instanceof PodError) error.message += ` (proposal saved to ${proposalPath})`;
    throw error;
  }

  const entry = posted.entry;
  const bodyBytes = Buffer.from(entry.body, 'base64');
  let bodyJson;
  try {
    bodyJson = JSON.parse(bodyBytes.toString('utf8'));
  } catch {
    throw new PodError('Rekor entry body is not JSON; refusing to record the anchor', 'EREKOR');
  }
  if (bodyJson?.spec?.data?.hash?.value !== manifestFileSha256) {
    throw new PodError('Rekor entry digest does not match the manifest bytes', 'EREKOR');
  }
  const proof = entry.verification?.inclusionProof;
  const anchor = {
    v: 1,
    type: 'rekor',
    rekorUrl: url,
    manifestId: manifest.id,
    manifestFileSha256,
    manifestBytes: manifestBytes.length,
    anchorKey: {
      alg: 'ecdsa-p256-sha256',
      publicKeyPem: key.publicPem,
      fingerprint: key.fingerprint,
    },
    logPublicKeyPem,
    logKeySha256,
    logKeyHash: logKeySha256.slice(0, 8),
    rekor: {
      uuid: posted.uuid,
      logIndex: Number(entry.logIndex),
      integratedTime: Number(entry.integratedTime),
      logID: entry.logID ?? null,
      body: entry.body,
      signedEntryTimestamp: entry.verification?.signedEntryTimestamp ?? null,
      inclusionProof: proof
        ? {
            hashes: proof.hashes,
            rootHash: proof.rootHash,
            treeSize: Number(proof.treeSize),
            logIndex: Number(proof.logIndex ?? entry.logIndex),
            checkpoint: proof.checkpoint ?? null,
          }
        : null,
    },
    createdAt: new Date().toISOString(),
  };
  const file = anchorPath(root, manifest.id);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(anchor, null, 2)}\n`, 'utf8');
  return { proposal, anchor, anchorPath: file, manifestFileSha256 };
}

export async function loadAnchor(root, manifestId) {
  try {
    return JSON.parse(await readFile(anchorPath(root, manifestId), 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function verifyAnchor({ manifest, manifestPath, anchor, online = false, fetchImpl = fetch }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail ?? '' });
  const manifestBytes = await readFile(path.resolve(manifestPath));

  add('anchor:format', anchor?.v === 1 && anchor?.type === 'rekor', `v${anchor?.v ?? '?'} ${anchor?.type ?? '?'}`);
  add('anchor:manifest-id', !manifest || anchor?.manifestId === manifest.id, String(anchor?.manifestId ?? '').slice(0, 24));
  add('anchor:manifest-hash', sha256Hex(manifestBytes) === anchor?.manifestFileSha256,
    `${sha256Hex(manifestBytes).slice(0, 12)} vs ${String(anchor?.manifestFileSha256 ?? '').slice(0, 12)}`);

  let bodyJson = null;
  let bodyBytes = null;
  try {
    bodyBytes = Buffer.from(anchor?.rekor?.body ?? '', 'base64');
    bodyJson = JSON.parse(bodyBytes.toString('utf8'));
  } catch {
    add('anchor:entry-body', false, 'entry body is not valid base64 JSON');
  }
  if (bodyJson) {
    add('anchor:entry-body',
      bodyJson.kind === 'hashedrekord' && bodyJson.spec?.data?.hash?.value === anchor.manifestFileSha256,
      `${bodyJson.kind ?? '?'} digest ${String(bodyJson.spec?.data?.hash?.value ?? '').slice(0, 12)}`);
  }

  let signatureOk = false;
  let signatureDetail = '';
  try {
    const publicKey = createPublicKey(anchor.anchorKey.publicKeyPem);
    const signature = Buffer.from(bodyJson.spec.signature.content, 'base64');
    signatureOk = cryptoVerify('sha256', manifestBytes, publicKey, signature);
  } catch (error) {
    signatureDetail = causeMessage(error);
  }
  add('anchor:signature', signatureOk,
    signatureOk ? anchor.anchorKey.fingerprint : signatureDetail || 'signature does not verify');

  let keyOk = false;
  try {
    const bodyPem = Buffer.from(bodyJson.spec.signature.publicKey.content, 'base64').toString('utf8');
    keyOk = createPublicKey(bodyPem).export({ type: 'spki', format: 'der' })
      .equals(createPublicKey(anchor.anchorKey.publicKeyPem).export({ type: 'spki', format: 'der' }));
  } catch {
    keyOk = false;
  }
  add('anchor:public-key', keyOk, keyOk ? 'entry key matches anchor key' : 'entry key differs from anchor key');

  // --- log key, SET, and checkpoint -------------------------------------
  let logKeyPem = typeof anchor.logPublicKeyPem === 'string' ? anchor.logPublicKeyPem : null;
  let onlineLogKeyPem = null;
  if (online) {
    try {
      onlineLogKeyPem = await fetchLogPublicKey(anchor.rekorUrl, fetchImpl);
      const normalized = normalizePem(logKeyPem);
      const current = normalizePem(onlineLogKeyPem);
      if (!normalized) {
        logKeyPem = onlineLogKeyPem;
        add('anchor:online-log-key', true, 'fetched current log key (anchor recorded none)');
      } else {
        add('anchor:online-log-key', normalized === current, normalized === current ? 'current log key matches' : 'log key rotated since anchoring');
      }
    } catch (error) {
      add('anchor:online-log-key', false, causeMessage(error));
    }
  }

  let logKeyDerHex = null;
  try {
    if (!logKeyPem) throw new Error('anchor has no recorded log public key; re-anchor or use --online');
    logKeyDerHex = sha256Hex(createPublicKey(logKeyPem).export({ type: 'spki', format: 'der' }));
    add('anchor:log-key', true, `key ${logKeyDerHex.slice(0, 12)}`);
  } catch (error) {
    add('anchor:log-key', false, causeMessage(error));
  }
  add('anchor:log-id', Boolean(logKeyDerHex) && String(anchor.rekor.logID ?? '').toLowerCase() === logKeyDerHex,
    `${String(anchor.rekor.logID ?? '').slice(0, 12)} vs ${String(logKeyDerHex ?? '').slice(0, 12)}`);

  let setOk = false;
  try {
    if (!logKeyPem || !anchor.rekor.signedEntryTimestamp) throw new Error('missing SET or log key');
    const payload = {
      body: anchor.rekor.body,
      integratedTime: Number(anchor.rekor.integratedTime),
      logID: String(anchor.rekor.logID ?? ''),
      logIndex: Number(anchor.rekor.logIndex),
    };
    setOk = cryptoVerify(
      'sha256',
      Buffer.from(canonicalize(payload), 'utf8'),
      createPublicKey(logKeyPem),
      Buffer.from(anchor.rekor.signedEntryTimestamp, 'base64'),
    );
    add('anchor:set', setOk, setOk ? 'signed by log key' : 'SET signature mismatch');
  } catch (error) {
    add('anchor:set', false, causeMessage(error));
  }

  try {
    if (!logKeyPem) throw new Error('missing log key');
    const checkpoint = verifyCheckpoint(
      anchor.rekor.inclusionProof?.checkpoint,
      logKeyPem,
      String(anchor.rekor.inclusionProof?.rootHash ?? '').toLowerCase(),
      Number(anchor.rekor.inclusionProof?.treeSize ?? -1),
    );
    add('anchor:checkpoint', checkpoint.ok, checkpoint.detail);
  } catch (error) {
    add('anchor:checkpoint', false, causeMessage(error));
  }

  let proofOk = false;
  let treeSize = null;
  try {
    const proof = anchor.rekor.inclusionProof;
    treeSize = proof?.treeSize ?? null;
    // Rekor exposes the entry's global logIndex separately from the index used
    // inside the Merkle tree; the inclusion proof is defined over the latter.
    const merkleIndex = Number(proof?.logIndex ?? anchor.rekor.logIndex);
    if (!Number.isInteger(merkleIndex) || merkleIndex < 0 || merkleIndex >= Number(proof?.treeSize ?? 0)) {
      throw new Error(`inclusion proof index ${merkleIndex} is outside treeSize ${proof?.treeSize}`);
    }
    const leafHash = hashLeaf(bodyBytes);
    const root = computeRoot(merkleIndex, proof.treeSize, leafHash, proof.hashes);
    proofOk = root === String(proof.rootHash).toLowerCase();
    add('anchor:inclusion-proof', proofOk, `merkleIndex ${merkleIndex} / ${proof.treeSize} → ${root.slice(0, 12)}`);
  } catch (error) {
    add('anchor:inclusion-proof', false, causeMessage(error));
  }

  let onlineResult = null;
  if (online) {
    try {
      const url = `${anchor.rekorUrl.replace(/\/$/, '')}/api/v1/log/entries/${anchor.rekor.uuid}`;
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      const fetched = payload[anchor.rekor.uuid];
      if (!fetched) throw new Error('entry not found in response');
      const sameBody = fetched.body === anchor.rekor.body;
      const sameUuidKey = Object.keys(payload)[0] === anchor.rekor.uuid;
      onlineResult = { ok: sameBody && sameUuidKey, logIndex: Number(fetched.logIndex), integratedTime: Number(fetched.integratedTime) };
      add('anchor:online', onlineResult.ok, `rekor uuid ${anchor.rekor.uuid.slice(0, 16)}…`);
    } catch (error) {
      onlineResult = { ok: false, error: causeMessage(error) };
      add('anchor:online', false, onlineResult.error);
    }
  }

  const ok = checks.every((check) => check.ok);
  return {
    ok,
    checks,
    anchor: {
      uuid: anchor.rekor?.uuid,
      url: anchor.rekorUrl,
      logIndex: anchor.rekor?.logIndex,
      integratedTime: anchor.rekor?.integratedTime,
      treeSize,
      fingerprint: anchor.anchorKey?.fingerprint,
      entryUrl: `${String(anchor.rekorUrl ?? '').replace(/\/$/, '')}/api/v1/log/entries/${anchor.rekor?.uuid ?? ''}`,
    },
    online: onlineResult,
  };
}

// ---------------------------------------------------------------------------
// RFC 6962 hashing and inclusion-proof reconstruction (as verified by Rekor's
// own Go verifier: transparency-dev/merkle/proof.VerifyInclusion).
// ---------------------------------------------------------------------------

export function hashLeaf(bytes) {
  return sha256Hex(Buffer.concat([Buffer.from([0]), Buffer.from(bytes)]));
}

function hashChildren(left, right) {
  return createHash('sha256').update(Buffer.from([1])).update(left).update(right).digest();
}

function bitLength(value) {
  let n = BigInt(value);
  let length = 0;
  while (n > 0n) {
    length += 1;
    n >>= 1n;
  }
  return length;
}

function popcount(value) {
  let n = BigInt(value);
  let count = 0;
  while (n > 0n) {
    count += Number(n & 1n);
    n >>= 1n;
  }
  return count;
}

export function computeRoot(index, size, leafHashHex, proofHex) {
  const leaf = Buffer.from(leafHashHex, 'hex');
  const hashes = (proofHex ?? []).map((hash) => Buffer.from(hash, 'hex'));
  const idx = BigInt(index);
  const inner = bitLength(idx ^ (BigInt(size) - 1n));
  const border = popcount(idx >> BigInt(inner));
  if (hashes.length !== inner + border) {
    throw new Error(`wrong proof size ${hashes.length}, want ${inner + border}`);
  }
  let root = leaf;
  for (let level = 0; level < inner; level += 1) {
    const sibling = hashes[level];
    root = (idx >> BigInt(level)) & 1n ? hashChildren(sibling, root) : hashChildren(root, sibling);
  }
  for (let level = inner; level < inner + border; level += 1) {
    root = hashChildren(hashes[level], root);
  }
  return root.toString('hex');
}

function causeMessage(error) {
  if (!error) return 'unknown error';
  if (error.cause?.code) return `${error.cause.code}: ${error.message}`;
  return error.message ?? String(error);
}

function extractRekorMessage(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed.message ?? text.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

export async function fetchLogPublicKey(url, fetchImpl = fetch) {
  const endpoint = `${String(url).replace(/\/$/, '')}/api/v1/log/publicKey`;
  let response;
  try {
    response = await fetchImpl(endpoint, { signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new PodError(`could not fetch Rekor log public key: ${causeMessage(error)}`, 'EREKOR');
  }
  const text = await response.text();
  if (!response.ok || !text.includes('BEGIN PUBLIC KEY')) {
    throw new PodError(`Rekor log public key response is invalid (HTTP ${response.status})`, 'EREKOR');
  }
  return normalizePem(text);
}

function normalizePem(value) {
  if (typeof value !== 'string' || value.trim() === '') return '';
  return `${value.trim()}\n`;
}

/**
 * Verify a Rekor checkpoint (signed note) with the log public key.
 *
 * Format: "<origin>\n<treeSize>\n<base64 rootHash>\n\n— <name> <base64(4-byte
 * key hash || ECDSA signature)>". The signature covers the note text before
 * the blank line, ECDSA-SHA256; the embedded key hash is the first four bytes
 * of SHA-256 over the SPKI DER public key.
 */
export function verifyCheckpoint(checkpoint, logPublicKeyPem, expectedRootHashHex, expectedTreeSize) {
  if (typeof checkpoint !== 'string' || checkpoint.trim() === '') {
    return { ok: false, detail: 'no checkpoint in inclusion proof' };
  }
  const split = checkpoint.lastIndexOf('\n\n');
  if (split < 0) return { ok: false, detail: 'malformed checkpoint: no signature block' };
  const noteText = checkpoint.slice(0, split + 1);
  const signatureBlock = checkpoint.slice(split + 2);
  if (!signatureBlock.endsWith('\n')) return { ok: false, detail: 'malformed checkpoint: signature block' };

  const logKey = createPublicKey(logPublicKeyPem);
  const keyHash = sha256Hex(logKey.export({ type: 'spki', format: 'der' })).slice(0, 8);
  let verified = false;
  let signerName = '';
  for (const line of signatureBlock.split('\n')) {
    if (!line) continue;
    if (!line.startsWith('— ')) return { ok: false, detail: 'malformed checkpoint signature line' };
    const rest = line.slice(2);
    const space = rest.indexOf(' ');
    if (space <= 0) return { ok: false, detail: 'malformed checkpoint signature' };
    const name = rest.slice(0, space);
    const raw = Buffer.from(rest.slice(space + 1), 'base64');
    if (raw.length < 5) return { ok: false, detail: 'short checkpoint signature' };
    if (raw.subarray(0, 4).toString('hex') !== keyHash) continue;
    if (!cryptoVerify('sha256', Buffer.from(noteText, 'utf8'), logKey, raw.subarray(4))) {
      return { ok: false, detail: `invalid checkpoint signature for ${name}` };
    }
    signerName = name;
    verified = true;
    break;
  }
  if (!verified) return { ok: false, detail: 'checkpoint not signed by the log key' };

  const bodyLines = noteText.split('\n');
  const origin = bodyLines[0] ?? '';
  const size = Number(bodyLines[1]);
  const rootHash = Buffer.from(bodyLines[2] ?? '', 'base64').toString('hex');
  const matches = size === Number(expectedTreeSize) && rootHash === String(expectedRootHashHex).toLowerCase();
  return {
    ok: matches,
    detail: matches
      ? `${signerName} · ${origin} · size ${size} · root matches`
      : `checkpoint size/root mismatch (checkpoint ${size}/${rootHash.slice(0, 12)}, proof ${expectedTreeSize}/${String(expectedRootHashHex).slice(0, 12)})`,
    origin,
    size,
    rootHash,
  };
}
