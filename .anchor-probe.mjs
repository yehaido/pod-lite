import { generateKeyPairSync, sign } from 'node:crypto';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const artifact = Buffer.from('pod-anchor-probe: rekord type, ed25519, 2026-12-12', 'utf8');
const signature = sign(null, artifact, privateKey);
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
const entry = {
  apiVersion: '0.0.1',
  kind: 'rekord',
  spec: {
    data: { content: artifact.toString('base64') },
    signature: {
      content: signature.toString('base64'),
      format: 'x509',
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
console.log(text.slice(0, 1200));
if (res.ok) {
  const data = JSON.parse(text);
  const uuid = Object.keys(data)[0];
  const v = data[uuid];
  console.log('uuid=', uuid, 'logIndex=', v.logIndex, 'integratedTime=', v.integratedTime);
  console.log('body-decoded=', Buffer.from(v.body, 'base64').toString('utf8').slice(0, 600));
  console.log('verification keys=', Object.keys(v.verification || {}));
  console.log('inclusionProof=', JSON.stringify(v.verification?.inclusionProof || {}).slice(0, 400));
}
