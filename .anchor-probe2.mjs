import { createHash, generateKeyPairSync, sign } from 'node:crypto';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const artifact = Buffer.from('pod-anchor-probe: hashedrekord + ECDSA P-256, 2026-12-12', 'utf8');
const digest = createHash('sha256').update(artifact).digest('hex');
// ECDSA-SHA256 over the artifact: the ECDSA verification input is sha256(artifact), which is exactly the digest Rekor checks.
const signature = sign('sha256', artifact, privateKey);
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
const entry = {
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
const url = process.env.REKOR_URL || 'https://rekor.sigstage.dev';
const res = await fetch(`${url}/api/v1/log/entries`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(entry),
  signal: AbortSignal.timeout(20000),
});
const text = await res.text();
console.log('POST', url, '=>', res.status);
console.log(text.slice(0, 1500));
if (res.ok) {
  const data = JSON.parse(text);
  const uuid = Object.keys(data)[0];
  const v = data[uuid];
  console.log('uuid=', uuid, 'logIndex=', v.logIndex, 'integratedTime=', v.integratedTime);
  console.log('body-decoded=', Buffer.from(v.body, 'base64').toString('utf8').slice(0, 900));
  console.log('verification keys=', Object.keys(v.verification || {}));
  console.log('inclusionProof=', JSON.stringify(v.verification?.inclusionProof || {}).slice(0, 500));
}
