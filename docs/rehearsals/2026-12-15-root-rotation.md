# Rehearsal: root rotation 1-of-1 → 2-of-3 (2026-12-15)

Status: **passed** on disposable keys. Production trust root was **not** rotated;
it remains root v1 (`sha256:9653d64891f21c7abfed49a04c3fac21f8f53d658a8ea92193bcac51bd49bc11`).
This rehearsal validates the cross-signing procedure and client update path so
the real rotation can be performed when independent custodians are available.

## Scope

- Build a disposable trust v1 with a 1-of-1 root and staging Rekor pin.
- Generate three disposable new root keys and rotate the root to 2-of-3:
  - new root v2 signed by the old root threshold (1) **and** the new root
    threshold (2);
  - targets/snapshot/timestamp copied unchanged (their role keys are preserved
    by the new root).
- Verify a client with cached root v1 accepts candidate v2.
- Verify a client with cached root v2 rejects root v1 (rollback).
- Negative cases covered by unit tests: missing old signature, insufficient new
  signatures.

## Results

| Step | Result |
| --- | --- |
| old root v1 (1-of-1) | `sha256:47818e3776e9c290f6118d2bdf482d19c882a7d02a077c4e8b9b55fda72b8c28` |
| rotate v1 → v2 | exit 0; new root role 2-of-3; 4 signatures (1 old + 3 new) |
| new root v2 (2-of-3) | `sha256:4e66330629d67743272d6c98d9ebe5334018e742a404a512f41818c4d4e03f8e` |
| new root key IDs | `97f0f156f0e5…`, `f856d9ebbeea…`, `99963e2262f2…` |
| cached v1 → candidate v2 | verified; root v1 → v2; targets/snapshot/timestamp unchanged |
| cached v2 → candidate v1 | rejected: `trust-root:rollback — cached v2, candidate v1` |
| unit tests | 9/9 trust-root tests passing |

Disposable key material was created under a temporary directory and deleted
after this rehearsal; none of it is committed or relevant to production.

## Procedure (actual rotation)

```bash
# 1. Generate three root keys under separate custodians (offline, never commit)
#    Each custodian runs:
pod-lite trust keygen --role root --out /secure/root-<n>.pem

# 2. Collect two old-root signatures if the old root threshold > 1.
#    For the current 1-of-1 root, one old root key is required.

# 3. Cross-sign the new root (2-of-3) with old + new thresholds.
node scripts/rotate-trust-root.mjs \
  --trust-dir trust \
  --out-dir trust-next \
  --old-root-key ../.pod/trust-keys/root.pem \
  --new-root-key /secure/root-1.pem \
  --new-root-key /secure/root-2.pem \
  --new-root-key /secure/root-3.pem \
  --new-threshold 2

# 4. Verify before publishing (client cache scenario)
pod-lite trust update --trust-dir trust-next \
  --fingerprint "$(tr -d '[:space:]' < trust-next/root.fingerprint)"

# 5. Publish root.json + root.<version>.json + new root.fingerprint, then commit
#    targets/snapshot/timestamp are unchanged; no receipt re-seal is required
#    for the root change alone, but any commit to main still invalidates the
#    committed release receipt snapshot until a new release is cut.
```

The new fingerprint must be published out of band (release notes / docs). A
client that already bootstrapped v1 verifies v2 via the old root signature; a
new client bootstraps with the new fingerprint.

## Negative checks (covered by `test/trustroot.test.mjs`)

- v2 signed only by new keys (no old signature) → `verifyRootUpdate` fails.
- v2 signed by old key + only one new key (threshold 2) → `verifyRoot` and
  `verifyRootUpdate` fail.
- v2 → v1 downgrade from a cached v2 → `trust-root:rollback` fails.

## Follow-up

Actual 2-of-3 operation requires three independent root key holders and a
documented signing ceremony. Until then production remains 1-of-1, which is
recorded as a residual risk in [THREAT-MODEL.md](../THREAT-MODEL.md) and
[TRUST-ROOT.md](../TRUST-ROOT.md).
