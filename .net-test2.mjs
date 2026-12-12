const urls = ['https://rekor.sigstage.dev/api/v1/log/publicKey', 'https://rekor.sigstore.dev/api/v1/log/publicKey'];
for (const url of urls) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    console.log(url, '=>', res.status, text.slice(0, 60).replace(/\n/g, ' '));
  } catch (error) {
    console.log(url, '=> FAIL', error.cause?.code || error.name, error.message);
  }
}
