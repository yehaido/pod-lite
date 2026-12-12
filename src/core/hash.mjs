import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { canonicalBytes } from './canonical.mjs';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Text(text) {
  return sha256Hex(Buffer.from(text, 'utf8'));
}

export function sha256Canonical(value) {
  return sha256Hex(canonicalBytes(value));
}

export function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export function truncateUtf8(text, maxBytes) {
  if (typeof text !== 'string') return '';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let end = Math.min(text.length, maxBytes);
  while (end > 0 && Buffer.byteLength(text.slice(0, end), 'utf8') > maxBytes) end -= 1;
  return text.slice(0, end);
}
