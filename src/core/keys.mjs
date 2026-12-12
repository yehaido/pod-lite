import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from 'node:crypto';
import { canonicalBytes } from './canonical.mjs';
import { sha256Hex } from './hash.mjs';

/**
 * Ed25519 keys for PoD receipts.
 *
 * The private key never enters a manifest. Every manifest carries the SPKI
 * public key plus a signature over the canonical payload, so a reviewer can
 * verify authenticity without any prior key exchange and without trusting the
 * agent that produced the receipt.
 */

export function generateKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicKeyBase64: exportPublicKey(publicKey),
    fingerprint: fingerprintOf(exportPublicKey(publicKey)),
  };
}

export function exportPublicKey(publicKeyObject) {
  return publicKeyObject.export({ type: 'spki', format: 'der' }).toString('base64');
}

export function importPrivateKey(privatePem) {
  return createPrivateKey(privatePem);
}

export function importPublicKey(publicKeyBase64) {
  return createPublicKey({
    key: Buffer.from(publicKeyBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });
}

export function signPayload(privateKey, payload) {
  const signature = sign(null, canonicalBytes(payload), privateKey);
  return signature.toString('base64');
}

export function verifyPayload(publicKeyBase64, payload, signatureBase64) {
  try {
    return verify(
      null,
      canonicalBytes(payload),
      importPublicKey(publicKeyBase64),
      Buffer.from(signatureBase64, 'base64'),
    );
  } catch {
    return false;
  }
}

export function fingerprintOf(publicKeyBase64) {
  const der = Buffer.from(publicKeyBase64, 'base64');
  return `ed25519:${sha256Hex(der).slice(0, 16)}`;
}
