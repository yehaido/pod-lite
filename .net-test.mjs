const url = 'https://rekor.sigstore.dev/api/v1/log/publicKey';
try {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  console.log('node fetch status', res.status, 'len', (await res.text()).length);
} catch (error) {
  console.log('node fetch failed:', error.cause?.code || error.name, error.message);
}
