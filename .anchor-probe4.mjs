import { createHash } from 'node:crypto';
const uuid = '5822c8c386ce073dec12638b8dda9df65ad0130cb793d89c29f37ecc52e73a18e92a4601eea8bce7';
const res = await fetch(`https://rekor.sigstage.dev/api/v1/log/entries/${uuid}`, { signal: AbortSignal.timeout(15000) });
const data = await res.json();
const entry = data[uuid];
const proof = entry.verification.inclusionProof;
const body = Buffer.from(entry.body, 'base64');
const H = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest();
const leaf0 = H(Buffer.from([0]), body);
const leafRaw = H(body);
function run(index, size, leaf, hashes, reverse, prefix) {
  let fn = index, sn = size - 1, r = leaf;
  const list = reverse ? [...hashes].reverse() : hashes;
  for (const h of list) {
    const sib = Buffer.from(h, 'hex');
    const pre = prefix ? Buffer.from([1]) : Buffer.alloc(0);
    if (fn % 2 === 1 || fn === sn) {
      r = H(pre, sib, r);
      while (fn % 2 === 0 && fn !== 0) { fn >>= 1; sn >>= 1; }
    } else {
      r = H(pre, r, sib);
    }
    fn >>= 1; sn >>= 1;
  }
  return r.toString('hex');
}
const target = proof.rootHash;
for (const leafName of ['leaf0','leafRaw']) {
  for (const reverse of [false,true]) {
    for (const prefix of [true,false]) {
      const out = run(entry.logIndex, proof.treeSize, leafName==='leaf0'?leaf0:leafRaw, proof.hashes, reverse, prefix);
      console.log(leafName, 'reverse='+reverse, 'prefix='+prefix, out === target ? 'MATCH' : out.slice(0,12));
    }
  }
}
console.log('target', target, 'size', proof.treeSize, 'index', entry.logIndex, 'proofLen', proof.hashes.length);
