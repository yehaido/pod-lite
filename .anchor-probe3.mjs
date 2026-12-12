import { createHash } from 'node:crypto';
const uuid = '5822c8c386ce073dec12638b8dda9df65ad0130cb793d89c29f37ecc52e73a18e92a4601eea8bce7';
const url = `https://rekor.sigstage.dev/api/v1/log/entries/${uuid}`;
const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
const data = await res.json();
const entry = data[uuid];
const proof = entry.verification.inclusionProof;
const body = Buffer.from(entry.body, 'base64');
console.log('status', res.status, 'logIndex', entry.logIndex, 'treeSize', proof.treeSize, 'hashes', proof.hashes.length);
const H = (a, b) => createHash('sha256').update(a).update(b).digest();
const leafHash = H(Buffer.from([0]), body);
function verifyInclusion(index, size, leaf, hashes) {
  let fn = index;
  let sn = size - 1;
  let r = leaf;
  for (const h of hashes) {
    const sibling = Buffer.from(h, 'hex');
    if (fn % 2 === 1 || fn === sn) {
      r = H(Buffer.from([1]), Buffer.concat([sibling, r]));
      while (fn % 2 === 0 && fn !== 0) {
        fn >>= 1; sn >>= 1;
      }
    } else {
      r = H(Buffer.from([1]), Buffer.concat([r, sibling]));
    }
    fn >>= 1; sn >>= 1;
  }
  return r.toString('hex');
}
const root = verifyInclusion(entry.logIndex, proof.treeSize, leafHash, proof.hashes);
console.log('computed root', root);
console.log('expected root', proof.rootHash);
console.log('match:', root === proof.rootHash);
console.log('checkpoint head:', proof.checkpoint?.split('\n')[0], proof.checkpoint?.split('\n')[1]);
