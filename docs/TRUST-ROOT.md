# Trust root

Status: **v0.2.1 implementation**. Companion documents:
[THREAT-MODEL.md](THREAT-MODEL.md), [ARCHITECTURE.md](ARCHITECTURE.md),
[RFC-0001](rfcs/0001-trust-root.md), [CI.md](CI.md).

PoD-lite v0.2 adds signed trust metadata under [`../trust/`](../trust/) so a
verifier no longer has to trust a repository checkout for Rekor log pins,
approver identities or witness identities. The transport (git/HTTPS) is still
untrusted: the signatures are what matter.

## Current root (v0.2.1, solo-maintainer bootstrap)

```text
root version       1
root fingerprint   sha256:9653d64891f21c7abfed49a04c3fac21f8f53d658a8ea92193bcac51bd49bc11
root expires       2027-12-13T11:04:41.497Z
targets version    2
targets expires    2027-06-13T12:44:54.397Z
timestamp expires  2027-03-15T12:44:54.405Z
```

Pinned Rekor logs (signed in targets v2):

| Environment | URL | logID | Key file sha256 |
| --- | --- | --- | --- |
| staging | `https://rekor.sigstage.dev` | `d32f30a3c32d639c2b762205a21c7bb07788e68283a4ae6f42118723a1bea496` | verified by earlier ceremony |
| production | `https://rekor.sigstore.dev` | `c0d23d6ad406973f9559f3ba2d1ca01f84147d8ffc5b8445c224f98b9591801d` | `dce5ef715502ec9f3cdfd11f8cc384b31a6141023d3e7595e9908a81cb6241bd` |

The production key was verified against **both** the Rekor API
(`/api/v1/log/publicKey`) and the Sigstore TUF `rekor.pub` target; the two
sources byte-match. Targets policy sets `release.requireEnvironment:
"production"`.

| Role | Key ID | Threshold | Custody |
| --- | --- | --- | --- |
| root | `2f7d089f23a4a306d52d3767a4dfd5898d11616bbca6111d4a19e2502df8deeb` | 1 of 1 | offline, outside the repository |
| targets | `431c1a0aa38f4b032f92139cc31bb0a21a09f2e345c6d2ee419fa8789d6dfbfc` | 1 of 1 | offline, outside the repository |
| snapshot | `4283239085c9ec16dd3f8632f02c59bd6a66fc5e68ec5e90e784ac85befe43a7` | 1 of 1 | maintainer/CI (future rotation) |
| timestamp | `6837f64a1688b5fdb1d04f7a820368851c20a07cfa1b53401a99849dd375a42c` | 1 of 1 | scheduled CI (future) |

The private keys used for this bootstrap live **outside the repository**
(`<workspace>/.pod/trust-keys/`). Back them up offline; never commit them.
Replacing a key requires a new root version signed by both the old and new root
keys; use `scripts/rotate-trust-root.mjs` and the
[rotation rehearsal](../docs/rehearsals/2026-12-15-root-rotation.md).

This is deliberately honest about the stage: the metadata format supports
thresholds, but the project currently has one maintainer. 2-of-3 root custody
is the target before v1.0.

## Verify trust metadata

```bash
# First bootstrap: compare the fingerprint with an out-of-band value.
pod-lite trust fingerprint trust/root.json
pod-lite trust bootstrap \
  --root trust/root.json \
  --fingerprint sha256:9653d64891f21c7abfed49a04c3fac21f8f53d658a8ea92193bcac51bd49bc11

# Verify the committed metadata, update the local cache, and show versions.
pod-lite trust update --trust-dir trust \
  --fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
pod-lite trust info --trust-dir trust
```

A clean checkout / CI can bootstrap and verify in one step by passing the
fingerprint:

```bash
pod-lite trust update --trust-dir trust \
  --fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
```

The trusted cache lives in `.pod/trust/cache/` (gitignored). Offline mode uses
that cache:

```bash
pod-lite trust update --offline
```

## Verify a receipt against the trust root

```bash
pod-lite verify .pod/latest.json \
  --online \
  --require-anchor \
  --require-approvals \
  --require-pinned-log \
  --require-witness \
  --require-trust-root \
  --trust-dir trust \
  --trust-fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
```

This:

1. verifies the root self-signature, expiry and role definitions;
2. verifies targets/snapshot/timestamp signatures, expiries and hash bindings;
3. checks the anti-rollback versions against the local cache;
4. selects the Rekor pin by the anchor's `logId` and environment;
5. checks the committed approver/witness registries against hashes pinned in
   targets;
6. then runs the existing anchor/approval/witness/manifest checks.

`--require-production-log` additionally requires the anchor's log pin to be
tagged `environment: "production"`. Starting with v0.2.1, tagged release
receipts are anchored to production Rekor; staging remains available for local
development, demos and tests.

## Metadata layout

```
trust/
  root.json          root keys/roles/thresholds (self-signed)
  targets.json       Rekor pins, registry hashes, approval/witness policy
  snapshot.json      hash/size/version of targets.json
  timestamp.json     hash/size/version of snapshot.json (freshness)
  root.fingerprint   published sha256 of root.json (compare out of band)
```

## Updating metadata

- **Targets/snapshot/timestamp**: edit/rebuild the signed documents, increment
  their versions, publish a new snapshot+timestamp. Use
  `scripts/build-trust-root.mjs` with the key directory and `--reuse-root`
  when the root itself is unchanged.
- **Registry change**: update the registry, rebuild targets with new hashes,
  then re-seal release proofs.
- **Root rotation**: create a new root version signed by the old root threshold
  **and** the new root threshold; increment the version; publish the new
  fingerprint. Clients verify the cross-signature from their cached root.
  Rehearsed 1-of-1 → 2-of-3 on disposable keys in
  [`docs/rehearsals/2026-12-15-root-rotation.md`](rehearsals/2026-12-15-root-rotation.md);
  production remains 1-of-1 until three independent custodians exist.
- **Expiry**: timestamp is the freshness gate; a release gate fails closed when
  it expires. Rotate/sign before the expiry window.

```bash
# Rebuild metadata with existing keys (private keys outside the repo)
node scripts/build-trust-root.mjs \
  --keys-dir ../.pod/trust-keys \
  --reuse-root \
  --out trust \
  --targets-version 3 --snapshot-version 3 --timestamp-version 3
```

Production pin rebuild (as used for v0.2.1):

```bash
node scripts/build-trust-root.mjs \
  --keys-dir ../.pod/trust-keys \
  --reuse-root \
  --out trust \
  --targets-version 2 --snapshot-version 2 --timestamp-version 2 \
  --production-url https://rekor.sigstore.dev \
  --production-pubkey-sha256 dce5ef715502ec9f3cdfd11f8cc384b31a6141023d3e7595e9908a81cb6241bd \
  --release-environment production
```

The key hash above must be re-verified against both the Rekor API and the
Sigstore TUF target before any rebuild; never copy a key hash from a single
source.

## Automated timestamp refresh

Timestamp is the only role whose key is stored in CI. The scheduled workflow
[`.github/workflows/trust-timestamp.yml`](../.github/workflows/trust-timestamp.yml)
runs monthly and opens a PR when freshness is close to expiring:

1. reads the `POD_TRUST_TIMESTAMP_KEY` repository secret (the timestamp PEM);
2. runs `scripts/refresh-timestamp.mjs --days 90 --min-remaining-days 45`;
3. the script verifies root/targets/snapshot and bindings, builds a new
   timestamp with `version + 1`, signs it, verifies the whole bundle, then
   writes `trust/timestamp.json`;
4. CI verifies the refreshed metadata and opens
   `chore/trust-timestamp-<timestamp>` as a PR (never pushes to `main`).

The new expiry is capped by root and snapshot expiry, so a timestamp can never
outlive the metadata it points at. If the current timestamp is still more than
45 days from expiry, the script exits without changes.

Manual run / drill:

```bash
# Local dry run against a copy of trust/ (does not modify the repository)
node scripts/refresh-timestamp.mjs --key ../.pod/trust-keys/timestamp.pem \
  --force --days 90 --dry-run

# Trigger the workflow with force=true from the Actions UI or:
#   gh workflow run trust-timestamp.yml -f force=true
```

Secret setup:

```bash
# Store the timestamp private key as a repository secret (never commit it)
# GitHub UI: Settings -> Secrets and variables -> Actions -> New repository secret
# Name: POD_TRUST_TIMESTAMP_KEY
# Value: contents of .pod/trust-keys/timestamp.pem
```

If the workflow is unavailable or expired, sign manually:

```bash
node scripts/refresh-timestamp.mjs --key ../.pod/trust-keys/timestamp.pem \
  --force --days 90
node src/cli.mjs trust update --trust-dir trust \
  --fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
```

Security boundary: only freshness is delegated to CI. A leaked timestamp key
could refresh or freeze freshness, but cannot change Rekor pins, registry
hashes or approver/witness identities — those require the offline targets/root
keys. The secret is only available to the scheduled/dispatch job (not PRs).

## Key ceremony (bootstrap)

The current keys were generated on the maintainer's machine and stored outside
the repository. Before calling this production-grade:

1. copy the private keys to encrypted offline media and verify the backup;
2. record the root fingerprint in release notes / an external channel;
3. consider a second custodian for a future 2-of-3 root;
4. never paste private keys into CI logs or commits;
5. timestamp key is also stored in the protected `POD_TRUST_TIMESTAMP_KEY`
   Actions secret for scheduled refresh; rotate it via a root update if leaked;
6. rotate if a key might have leaked; old receipts remain verifiable against the
   historical key/pin.

## What this does and does not solve

Mitigated: first-use Rekor key substitution (signed pins), rollback/freeze of
trust files (versions + expiry), registry tampering (signed hashes), staging vs
production confusion (environment policy enforced by release verification).

Still open: no gossip/networked witness service, no root revocation broadcast,
actual 2-of-3 custody (rehearsed only), and a 1-of-1 root is weaker than a
threshold. See [THREAT-MODEL.md](THREAT-MODEL.md) for residual risks.
