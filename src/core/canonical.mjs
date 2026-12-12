/**
 * Deterministic JSON canonicalisation for PoD manifests.
 *
 * The same payload must hash and verify identically across platforms and
 * Node versions, so object keys are sorted recursively and undefined object
 * members are dropped. Arrays keep their order (order is meaningful data).
 */

export function canonicalize(value) {
  return JSON.stringify(normalize(value));
}

export function canonicalBytes(value) {
  return Buffer.from(canonicalize(value), 'utf8');
}

function normalize(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(normalize);
  if (value instanceof Date) return value.toISOString();
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const member = value[key];
    if (member === undefined || typeof member === 'function') continue;
    out[key] = normalize(member);
  }
  return out;
}
