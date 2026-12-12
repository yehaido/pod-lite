import { createHash } from 'node:crypto';
const uuid = '5822c8c386ce073dec12638b8dda9df65ad0130cb793d89c29f37ecc52e73a18e92a4601eea8bce7';
const res = await fetch(`https://rekor.sigstage.dev/api/v1/log/entries/${uuid}`, { signal: AbortSignal.timeout(15000) });
const data = await res.json();
const entry = data[uuid];
const proof = entry.verification.inclusionProof;
const body = Buffer.from(entry.body, 'base64');
const sha = (buf) => createHash('sha256').update(buf).digest();
const H = (a, b) => sha(Buffer.concat([Buffer.from([1]), a, b]));
const leaf = sha(Buffer.concat([Buffer.from([0]), body]));
const popcount = (n) => { let c = 0; while (n) { c += n & 1; n >>>= 1; } return c; };
const bitLen = (n) => { let l = 0; while (n) { l += 1; n >>>= 1; } return l; };
const index = Number(proof.logIndex ?? entry.logIndex);
const size = Number(proof.treeSize);
const inner = bitLen(index ^ (size - 1));
const border = popcount(index >>> inner);
console.log({ index, size, inner, border, proofLen: proof.hashes.length });
let hash = leaf;
const hashes = proof.hashes.map((h) => Buffer.from(h, 'hex'));
for (let i = 0; i < inner; i += 1) {
  const sib = hashes[i];
  hash = (index >>> i) & 1 ? H(sib, hash) : H(hash, sib);
}
for (let i = inner; i < inner + border; i += 1) {
  hash = H(hashes[i], hash);
}
console.log('computed', hash.toString('hex'));
console.log('expected', proof.rootHash);
console.log('match', hash.toString('hex') === proof.rootHash);
