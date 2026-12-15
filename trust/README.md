# Trust metadata

This directory contains the signed trust metadata used by PoD-lite v0.2+.

- `root.json` — root keys, role thresholds and expiries (self-signed)
- `targets.json` — Rekor log pins, registry hashes and policy
- `snapshot.json` — hash/version binding to `targets.json`
- `timestamp.json` — freshness binding to `snapshot.json`
- `root.fingerprint` — published sha256 of `root.json`

Current metadata: root v1, targets v2 (staging + production Rekor pins),
snapshot v2, timestamp v2.

Current fingerprint:

```text
sha256:9653d64891f21c7abfed49a04c3fac21f8f53d658a8ea92193bcac51bd49bc11
```

Never put private keys in this directory. The operator guide is
[`docs/TRUST-ROOT.md`](../docs/TRUST-ROOT.md); the design is
[`docs/rfcs/0001-trust-root.md`](../docs/rfcs/0001-trust-root.md).

Verify:

```bash
pod-lite trust update --trust-dir trust \
  --fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
```
