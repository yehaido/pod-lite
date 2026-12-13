# Trust root

Status: **v0.2.0 implementation**. Companion documents:
[THREAT-MODEL.md](THREAT-MODEL.md), [ARCHITECTURE.md](ARCHITECTURE.md),
[RFC-0001](rfcs/0001-trust-root.md), [CI.md](CI.md).

PoD-lite v0.2 adds signed trust metadata under [`../trust/`](../trust/) so a
verifier no longer has to trust a repository checkout for Rekor log pins,
approver identities or witness identities. The transport (git/HTTPS) is still
untrusted: the signatures are what matter.

## Current root (v0.2.0, solo-maintainer bootstrap)

```text
root version       1
root fingerprint   sha256:9653d64891f21c7abfed49a04c3fac21f8f53d658a8ea92193bcac51bd49bc11
root expires       2027-12-13T11:04:41.497Z
targets version    1
targets expires    2027-06-11T11:04:41.500Z
timestamp expires  2027-03-13T11:04:41.504Z
```

| Role | Key ID | Threshold | Custody |
| --- | --- | --- | --- |
| root | `2f7d089f23a4a306d52d3767a4dfd5898d11616bbca6111d4a19e2502df8deeb` | 1 of 1 | offline, outside the repository |
| targets | `431c1a0aa38f4b032f92139cc31bb0a21a09f2e345c6d2ee419fa8789d6dfbfc` | 1 of 1 | offline, outside the repository |
| snapshot | `4283239085c9ec16dd3f8632f02c59bd6a66fc5e68ec5e90e784ac85befe43a7` | 1 of 1 | maintainer/CI (future rotation) |
| timestamp | `6837f64a1688b5fdb1d04f7a820368851c20a07cfa1b53401a99849dd375a42c` | 1 of 1 | scheduled CI (future) |

The private keys used for this bootstrap live **outside the repository**
(`<workspace>/.pod/trust-keys/`). Back them up offline; never commit them.
Replacing a key requires a new root version signed by both the old and new root
keys (see the RFC).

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
tagged `environment: "production"`. v0.2.0 release receipts still use staging;
production pinning is scheduled for v0.2.1 (see the RFC decisions).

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
  `scripts/build-trust-root.mjs` with the key directory.
- **Registry change**: update the registry, rebuild targets with new hashes,
  then re-seal release proofs.
- **Root rotation**: create a new root version signed by the old root threshold
  **and** the new root threshold; increment the version; publish the new
  fingerprint. Clients verify the cross-signature from their cached root.
- **Expiry**: timestamp is the freshness gate; a release gate fails closed when
  it expires. Rotate/sign before the expiry window.

```bash
# Rebuild metadata with existing keys (private keys outside the repo)
node scripts/build-trust-root.mjs \
  --keys-dir ../.pod/trust-keys \
  --out trust
```

## Key ceremony (bootstrap)

The current keys were generated on the maintainer's machine and stored outside
the repository. Before calling this production-grade:

1. copy the private keys to encrypted offline media and verify the backup;
2. record the root fingerprint in release notes / an external channel;
3. consider a second custodian for a future 2-of-3 root;
4. never paste private keys into CI logs or commits;
5. rotate if a key might have leaked; old receipts remain verifiable against the
   historical key/pin.

## What this does and does not solve

Mitigated: first-use Rekor key substitution (signed pins), rollback/freeze of
trust files (versions + expiry), registry tampering (signed hashes), staging vs
production confusion (environment policy once production is enabled).

Still open: no gossip/networked witness service, no automated timestamp
refresh yet, no root revocation broadcast, and a 1-of-1 root is weaker than a
threshold. See [THREAT-MODEL.md](THREAT-MODEL.md) for residual risks.
