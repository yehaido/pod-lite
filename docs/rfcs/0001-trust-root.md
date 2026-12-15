# RFC-0001: Trust root, key rotation and production Rekor pinning

- **Status:** Accepted — implemented in v0.2.0 (trust metadata / 1-of-1
  bootstrap) and v0.2.1 (production Rekor pin + release gate); 2-of-3 custody
  and automated timestamp refresh remain
- **Author:** PoD-lite maintainers
- **Created:** 2026-12-13
- **Target:** v0.2.0
- **Supersedes:** none
- **Discussion:** GitHub PR on this branch

## 1. Summary

PoD-lite v0.1 verifies receipts cryptographically, but its trust inputs are
still lightweight: the Rekor log key is pinned with a TOFU record
(`.pod/trust/rekor.json`), and approver/witness identities are plain JSON
registries reviewed through git. There is no signed trust metadata, no key
rotation/expiry protocol, and no formal production-Rekor policy.

This RFC proposes a **TUF-inspired trust root** for PoD-lite:

- signed root/targets/snapshot/timestamp metadata;
- threshold roles and offline root keys;
- verifiable rotation and expiry for the Rekor log key, approver registry and
  witness registry;
- a bootstrapping flow that never silently trusts the first network response;
- separate staging and production Rekor pins, with historical pins retained so
  old receipts keep verifying;
- a migration path that keeps all existing v0.1 receipts valid.

It is intentionally **not** a full TUF implementation and does not claim TUF
compliance. The goal is to remove the highest-impact residual risks in the
v0.1 [threat model](../THREAT-MODEL.md) with a small, auditable, zero-dependency
design.

## 2. Motivation

The v0.1 threat model lists these residual risks:

| ID | Residual risk | Current mitigation | Gap |
| --- | --- | --- | --- |
| R1 | First Rekor log-key fetch is TOFU | TLS + human review + `.pod/trust/rekor.json` | A poisoned first fetch can pin a rogue log |
| R2 | No networked witness service | Local independent witness keys | Witness registry itself is not threshold-signed |
| R3 | No key revocation/expiry | Manual rotation docs | Old pins/registries never expire or downgrade-protect |
| R7 | Compromised CI/maintainer account | Branch protection / review | Trust files are only as strong as a git commit |

Concrete failure modes today:

1. A verifier that fetches trust files from the repository has no signed
   statement about *which* keys are authoritative; it trusts the git commit.
2. There is no anti-rollback protection: an attacker able to serve an older
   repository state can restore an old (possibly revoked) pin.
3. There is no expiry: a compromised or retired Rekor key remains acceptable
   forever unless a human edits a file.
4. Staging and production Rekor keys are not structurally separated; a verifier
   could accept a staging anchor for a production release if policy is wrong.
5. Approver and witness registries can be edited by anyone who can merge to
   `main`; there is no threshold signature over the registry itself.

For a project whose product is verifiable delivery, the trust root is part of
the product.

## 3. Goals and non-goals

### Goals

- Define a signed trust metadata set that a verifier can update and validate
  without trusting the transport (git hosting, HTTPS, CDN).
- Support threshold roles, key rotation, expiry and revocation for:
  - root metadata keys;
  - targets metadata keys;
  - snapshot/timestamp keys;
  - Rekor log keys (staging and production);
  - approver and witness registries.
- Preserve verification of all v0.1 receipts and pins.
- Provide a bootstrap flow with an out-of-band fingerprint check; never silently
  trust a first network fetch.
- Keep the design small enough for the existing zero-dependency Node.js codebase.
- Make the release workflow verify a commit-anchored trust root and fail closed
  when it is missing, expired or rolled back.
- Produce fixed test vectors so an independent verifier can be written in
  another language.

### Non-goals

- Implementing the full TUF specification or adopting a TUF client library
  (conflicts with the zero-runtime-dependency constraint).
- A networked witness/gossip service (tracked separately; R2 remains partially
  open).
- Organizational identity proofing (a signature binds a key, not a human).
- Certificate-transparency-style gossip for metadata.
- Changing receipt semantics or the v0.1 manifest format in this RFC. Trust
  metadata is verifier policy, not receipt content.

## 4. Terminology

| Term | Meaning |
| --- | --- |
| Trust root | The signed metadata set under `trust/` that defines authoritative keys and pins |
| Root role | Keys allowed to sign root metadata (key rotation, role changes) |
| Targets role | Keys allowed to sign the policy document: log pins, registry digests, thresholds |
| Snapshot role | Keys that sign hashes of the current targets metadata |
| Timestamp role | Keys that sign the current snapshot hash/version (freshness) |
| Log pin | A Rekor log identity: URL, logID, public key, environment, validity window |
| Trusted cache | Local copy of the last verified metadata versions (anti-rollback) |
| Bootstrap | First import of a trust root using an out-of-band fingerprint |
| Environment | `staging` or `production`; never mixed in one verification policy |

## 5. Current state in v0.1

Trust-relevant files today:

```
.pod/trust/rekor.json              TOFU pin for one Rekor log
.pod/approvers/registry.json       approver name -> public key + roles
.pod/witnesses/registry.json       witness name -> public key + role
.pod/anchors/<id>.json             Rekor entry + SET + checkpoint + inclusion proof
.pod/approvals/<id>.json           hash-linked approval chain + policy snapshot
.pod/anchors/<id>.witness.json     checkpoint co-signatures
```

The verifier:

1. loads the manifest and verifies its identity signature/content address;
2. hashes artifacts;
3. optionally verifies the anchor against the log key recorded **inside the
   anchor**, then compares it with the pinned log identity;
4. optionally verifies approvals/witnesses against registries on disk;
5. optionally replays commands.

The weak link is step 3's "compare with the pinned identity": the pin is only a
file in the same repository. If an attacker can rewrite the pin, they can make a
rogue log anchor look valid.

## 6. Threat model delta

This RFC addresses or changes the following threats from
[THREAT-MODEL.md](../THREAT-MODEL.md):

| Threat | New mitigation | Residual after RFC |
| --- | --- | --- |
| T3 replay/transplant | Registry digests and pins are signed in targets; metadata versions/anti-rollback | A compromised signer still signs a bad payload |
| T4 log substitution/split view | Log pin list signed by targets; logID binding; fingerprint bootstrap; expiry; optional online checkpoint | No gossip; split view still possible without witnesses |
| T5 malicious/compromised CI | Release verification requires signed targets; CI cannot silently rewrite pins; root keys offline | CI compromise can still modify code, but not trust metadata without threshold |
| T2 key compromise | Root/targets rotation with cross-signing; expiry; retired keys | No automatic revocation broadcast; cache poisoning remains a client concern |
| New: freeze attack | Timestamp metadata with short expiry; verifier warns/fails closed | Offline environments must accept explicit expiry policy |
| New: rollback attack | Local cache stores last verified versions; updates must increase versions | Client cache deletion resets to bootstrap fingerprint |
| New: mix-and-match | Snapshot hashes bind targets; timestamp binds snapshot | Implementation bugs are the main risk |
| New: bootstrap MITM | Bootstrap requires out-of-band fingerprint; no silent first fetch | User must actually compare the fingerprint |

## 7. Design

### 7.1 Principles

1. **Trust is signed, not transported.** Git, HTTPS and CDNs are untrusted
   transports for trust metadata.
2. **Small root, long-lived; online keys, short-lived.** Root keys stay offline;
   timestamp keys may be automated.
3. **Fail closed.** A release gate fails on missing/expired/rolled-back metadata.
4. **Separate environments.** Staging and production Rekor pins live in separate
   targets entries and cannot satisfy each other's policy.
5. **Historical verification never breaks.** Retired keys remain in metadata as
   retired; old receipts keep verifying under the policy recorded when they were
   anchored.
6. **No new runtime dependencies.** All verification uses Node.js `crypto` and
   the existing canonical JSON helpers.

### 7.2 Repository layout

```
trust/
  root.json                  latest root metadata (versioned in git history)
  root.<N>.json              archived root versions used for rotation
  targets.json               log pins, registry digests, policy parameters
  snapshot.json              hashes/sizes of targets.json
  timestamp.json             hash/size/version of snapshot.json (short expiry)
  README.md                  bootstrap fingerprint and rotation runbook
docs/
  trust-root.md              verifier-facing bootstrap instructions
  rfcs/0001-trust-root.md    this document
```

The local trusted cache lives under `.pod/trust/cache/` (ignored by git) and
stores the last verified `root.json`, `timestamp.json`, `snapshot.json` and
`targets.json` versions.

### 7.3 Roles, keys and thresholds

| Role | Algorithm | Custody | Recommended threshold | Expiry |
| --- | --- | --- | --- | --- |
| root | Ed25519 | Offline / hardware | 2 of 3 | 12 months |
| targets | Ed25519 | Offline / two maintainers | 2 of 3 | 6 months |
| snapshot | Ed25519 | CI or maintainer laptop | 1 of 2 | 3 months |
| timestamp | Ed25519 | CI (scheduled refresh) | 1 of 1 | 7 days |
| Rekor log | ECDSA P-256 | Log operator (external) | pinned in targets | operator rotation |
| approvers | Ed25519 | Team members | listed in targets | per registry policy |
| witnesses | Ed25519 | Independent operators | listed in targets | per registry policy |

Notes:

- **Solo maintainer today.** The project currently has one maintainer. A
  2-of-3 root cannot be honestly operated by one person. For v0.2.0, the root
  MAY be 1-of-1 with hardware-backed key custody, but the metadata format MUST
  support thresholds and the docs MUST state that 2-of-3 is the target. This is
  a governance decision, not a code blocker.
- Root keys MUST NOT be present in CI. Targets/snapshot/timestamp keys MAY be in
  CI secrets for automated rotation, but a release SHOULD require at least one
  human-approved targets signature.
- Key IDs are `sha256(canonical(key object))`, base64url-encoded or hex, and are
  recorded in metadata so signatures can name their key unambiguously.

### 7.4 Metadata formats

All metadata uses the same canonical JSON as manifests (sorted keys, UTF-8,
no undefined). Signatures are Ed25519 over the canonical payload **without** the
`signatures` field. The `signed` object carries `version`, `specVersion`,
`expires`, `_type` and role-specific fields.

`root.json` (abridged):

```json
{
  "signed": {
    "_type": "root",
    "specVersion": "1.0",
    "version": 1,
    "expires": "2027-12-13T00:00:00Z",
    "consistentSnapshot": true,
    "keys": {
      "<keyid-root-1>": {
        "scheme": "ed25519",
        "keytype": "ed25519",
        "publicKey": "<base64 SPKI DER>"
      }
    },
    "roles": {
      "root":      { "threshold": 2, "keyids": ["<keyid-root-1>", "<keyid-root-2>", "<keyid-root-3>"] },
      "targets":   { "threshold": 2, "keyids": ["<keyid-targets-1>", "<keyid-targets-2>"] },
      "snapshot":  { "threshold": 1, "keyids": ["<keyid-snapshot-1>", "<keyid-snapshot-2>"] },
      "timestamp": { "threshold": 1, "keyids": ["<keyid-timestamp-1>"] }
    }
  },
  "signatures": [
    { "keyid": "<keyid-root-1>", "sig": "<base64>" },
    { "keyid": "<keyid-root-2>", "sig": "<base64>" }
  ]
}
```

`targets.json` (policy):

```json
{
  "signed": {
    "_type": "targets",
    "specVersion": "1.0",
    "version": 1,
    "expires": "2027-06-13T00:00:00Z",
    "rekorLogs": [
      {
        "logId": "<rekor log id>",
        "url": "https://rekor.sigstage.dev",
        "environment": "staging",
        "status": "active",
        "publicKey": "<PEM>",
        "fingerprint": "sha256:<hex>",
        "validFrom": "2026-12-13T00:00:00Z",
        "validUntil": null
      },
      {
        "logId": "<production log id>",
        "url": "https://rekor.sigstore.dev",
        "environment": "production",
        "status": "active",
        "publicKey": "<PEM>",
        "fingerprint": "sha256:<hex>",
        "validFrom": "2026-12-13T00:00:00Z",
        "validUntil": null
      }
    ],
    "registries": {
      "approvers": { "path": ".pod/approvers/registry.json", "sha256": "<hex>", "size": 478 },
      "witnesses": { "path": ".pod/witnesses/registry.json", "sha256": "<hex>", "size": 478 }
    },
    "policies": {
      "approvals": { "threshold": 2, "roles": ["reviewer", "maintainer"], "requireRole": "maintainer" },
      "witnesses": { "threshold": 2 },
      "release": { "requireEnvironment": "production" }
    }
  },
  "signatures": [
    { "keyid": "<keyid-targets-1>", "sig": "<base64>" },
    { "keyid": "<keyid-targets-2>", "sig": "<base64>" }
  ]
}
```

`snapshot.json`:

```json
{
  "signed": {
    "_type": "snapshot",
    "specVersion": "1.0",
    "version": 1,
    "expires": "2027-03-13T00:00:00Z",
    "meta": {
      "targets.json": {
        "version": 1,
        "length": 12345,
        "hashes": { "sha256": "<hex>" }
      }
    }
  },
  "signatures": [{ "keyid": "<keyid-snapshot-1>", "sig": "<base64>" }]
}
```

`timestamp.json`:

```json
{
  "signed": {
    "_type": "timestamp",
    "specVersion": "1.0",
    "version": 1,
    "expires": "2026-12-20T00:00:00Z",
    "meta": {
      "snapshot.json": {
        "version": 1,
        "length": 6789,
        "hashes": { "sha256": "<hex>" }
      }
    }
  },
  "signatures": [{ "keyid": "<keyid-timestamp-1>", "sig": "<base64>" }]
}
```

### 7.5 Verifier update algorithm

Given a trusted cache/candidate metadata set and optional network access:

1. **Load cached root** (or bootstrap; §7.6).
2. If online, fetch newer root versions and verify sequentially:
   - each new root is signed by the old root threshold **and** the new root
     threshold (rotation) or by the current root threshold (same-key update);
   - version strictly increases; `expires` is in the future; spec version is
     supported.
3. Fetch `timestamp.json`; verify signature/keyid/threshold, expiry/version
   against cache; reject rollback.
4. Fetch `snapshot.json`; verify signature and that its hash/version match the
   timestamp entry.
5. Fetch `targets.json`; verify signature and that its hash/version match the
   snapshot entry.
6. Validate the resulting policy:
   - registry file hashes/sizes match the targets document;
   - at least one active pin matches the anchor's logID and environment;
   - thresholds/roles are internally consistent.
7. Persist only after all checks pass (write-then-rename; never partially trust).

Offline behavior:

- A verifier with a valid, unexpired cache may verify offline.
- For release gates, expired timestamp metadata MUST fail; a flag such as
  `--allow-expired-trust` is for forensics only and must print a prominent
  warning.
- `--offline` disables metadata refresh but not signature/expiry checks.

### 7.6 Bootstrap

TOFU is explicitly disallowed for the trust root. The first import requires an
out-of-band fingerprint:

```bash
# Print the fingerprint of a candidate root without trusting it.
pod-lite trust fingerprint trust/root.json

# Import after comparing with the published fingerprint (docs/release notes).
pod-lite trust bootstrap --root trust/root.json --fingerprint sha256:<expected>
```

The expected fingerprint is published in `SECURITY.md` or `docs/trust-root.md`
and included in release notes. A typo or wrong fingerprint fails closed.
The bootstrap command stores the root in the trusted cache and prints the root
version/expiry.

### 7.7 Rotation and expiry

**Root rotation** (scheduled or compromise):

1. Generate the next root version with new keys/thresholds.
2. Sign it with the old root threshold and the new root threshold (cross-sign).
3. Commit `root.<N+1>.json` and update `trust/root.json`.
4. Publish the new fingerprint and root version.

Clients verify the chain from their cached root; an attacker cannot push a new
root signed only by new keys.

**Targets/snapshot/timestamp rotation:**

- Targets changes are signed by targets keys and published with a new snapshot
  and timestamp.
- Snapshot/timestamp keys are rotated by a root update (role keyids change)
  followed by fresh metadata.

**Rekor log key rotation:**

- Add a new log entry with `status: "active"` and `validFrom`; keep the old entry
  as `status: "retired"` with `validUntil` or no end date for historical
  verification.
- New anchors MUST use an active log; verification selects the pin by the
  anchor's recorded `logId`.
- Never reuse a logID for a different key.

**Registry changes:**

- Approver/witness registry changes are reflected as new targets metadata with
  new hashes; old approvals are verified against the registry version bound into
  the approval chain/targets? (v0.1 approvals bind the policy hash, not registry
  hash; see §7.9.)

**Expiry defaults:**

| Metadata | Default validity | Refresh |
| --- | --- | --- |
| timestamp | 7 days | scheduled CI |
| snapshot | 90 days | on targets change |
| targets | 180 days | on policy change |
| root | 365 days | annual rotation |

### 7.8 Production Rekor pinning

Today the project pins the staging log for rehearsal. v0.2.0 introduces an
explicit environment policy:

```bash
# Development / demos / tests
pod-lite anchor latest --staging --pin

# Release receipts (after review of the production log key)
pod-lite anchor latest --environment production --pin
```

Requirements:

1. `targets.json` carries both staging and production entries; each has
   `environment`, `url`, `logId`, `publicKey`, `fingerprint` and validity.
2. The anchor sidecar MUST record the `logId` and URL returned by Rekor; the
   verifier MUST select the pin by `logId`, not by URL alone.
3. A staging anchor MUST NOT satisfy a production release policy
   (`policies.release.requireEnvironment: "production"`).
4. The release workflow MUST use production anchors for tagged releases and fail
   if the committed receipt's log is not production. Staging remains the default
   for local development and the demo.
5. Production log-key bootstrap MUST compare the key fingerprint against the
   Sigstore-published Rekor key/TUF target and a second out-of-band source; the
   reviewed fingerprint is recorded in the signed targets metadata.
6. Historical anchors on a now-retired log key remain verifiable; the verifier
   reports "retired key, anchored at <time>" rather than failing for old
   receipts.
7. The anchor key (ECDSA P-256) remains separate from the receipt key; it may be
   a CI secret in the protected `release` environment. Production anchoring
   requires an explicit manual approval step.

### 7.9 Registries and policy binding

- `targets.json` pins the approver and witness registry files by sha256 and size.
- Approval chains already bind a policy hash; in v0.2, that policy hash SHOULD
  cover the trust metadata version/targets hash so an approval cannot be
  replayed under a different registry policy.
- Witness co-signatures bind the checkpoint and anchor; the witness registry is
  pinned by targets. A witness removed after the fact does not invalidate an old
  receipt if the pinned historical registry can still be resolved; the policy
  should set a retention window.
- Verification output SHOULD include: trust root version, targets version,
  logID/environment, registry hashes and whether the metadata was fetched or
  cached.

### 7.10 Receipt portability

The trust root is **policy**, not receipt content. v0.2 verifiers load trust
metadata from a path/URL and verify receipts against it. The manifest format
stays `podVersion 0.1` initially, so existing receipts remain portable.

If a future version embeds a trust-root digest in the manifest, that requires
`podVersion 0.2` and a migration; it is out of scope here. For release proof
bundles, the trust metadata files should be committed alongside `.pod/` so the
exact policy used to verify a release is recoverable.

### 7.11 CLI surface

New/changed commands (names provisional):

```text
pod-lite trust fingerprint <root.json>
pod-lite trust bootstrap --root <file> --fingerprint <sha256:...>
pod-lite trust update [--offline] [--max-age <duration>]
pod-lite trust show [--json]
pod-lite trust rotate root --out <dir>
pod-lite trust sign targets --key <key> --out trust/targets.json
pod-lite trust sign snapshot --key <key> --out trust/snapshot.json
pod-lite trust sign timestamp --key <key> --out trust/timestamp.json
pod-lite anchor ... --environment staging|production
pod-lite verify ... --require-trust-root --require-production-log
```

Compatibility:

- `.pod/trust/rekor.json` (v0.1) remains readable; verifiers emit a deprecation
  warning.
- `--require-pinned-log` uses trust metadata when present, legacy pin otherwise.
- New `--require-trust-root` opts into strict signed metadata; release workflow
  switches to it after v0.2.0.

## 8. Migration and compatibility

| v0.1 artifact | v0.2 behavior |
| --- | --- |
| `.pod/trust/rekor.json` | Read; mapped to a legacy pin with `environment: staging`; warning |
| `.pod/approvers/registry.json` | Hash must match targets; legacy mode allowed without root |
| `.pod/witnesses/registry.json` | Same as approvers |
| v0.1 manifests/anchors | Unchanged verification semantics; optional trust metadata gates |
| v0.1 release receipts | Remain valid; no re-anchoring required |
| v0.1 CLI flags | Kept; new flags opt in |

Roll-out:

1. Ship trust-root parsing/verification and test vectors (no enforcement).
2. Dual mode: verify both trust root and legacy pin; report differences.
3. Make `--require-trust-root` available for release gates; migrate release
   workflow.
4. Deprecate legacy pin for release gates after one release cycle.
5. Update `SECURITY.md`, `THREAT-MODEL.md`, `ARCHITECTURE.md`, `RELEASE.md` and
   the trust runbook.

## 9. Security analysis

### Mitigated

- **First-use MITM**: bootstrap fingerprint; no silent TOFU.
- **Freeze**: timestamp expiry; release gate fail-closed.
- **Rollback**: monotonic versions plus cached last-verified metadata.
- **Mix-and-match**: snapshot/timestamp hash binding.
- **Log pin substitution**: signed targets; pin selection by logID.
- **Staging/production confusion**: explicit environment policy.
- **Registry tampering**: signed registry hashes.

### Residual

- Client cache deletion resets to bootstrap; users must compare fingerprints.
- Root-key compromise before rotation is detected only by out-of-band notice.
- No gossip for split-view detection; witnesses remain the mitigation.
- Clock skew can cause false expiry failures; document tolerance.
- History retention requires keeping retired log keys/registries; policy must
  define how long.
- Solo-maintainer threshold is a governance limitation; 1-of-1 root is better
  than unsigned pins but not equivalent to 2-of-3.

### Operational requirements

- Root key custody: offline machine/hardware token, encrypted backup, documented
  recovery.
- Targets signing: two-person review for production pin changes.
- Timestamp refresh: scheduled workflow with a short-lived key; monitor failures.
- Release checklist: verify trust root fingerprint and version, and commit the
  proof bundle.

## 10. Test plan and vectors

Unit tests:

- canonical key IDs and key object hashing;
- threshold/signature sufficiency and duplicate-key rejection;
- root rotation cross-sign (old+new thresholds);
- version rollback, expiry, spec-version rejection;
- snapshot/targets hash mismatch;
- staging vs production pin selection;
- retired-key historical verification;
- registry hash mismatch;
- legacy pin migration.

Integration tests:

- simulated metadata host (local files) with valid, expired, rolled-back and
  tampered metadata;
- release workflow with production pin fixture;
- CLI bootstrap with correct/wrong fingerprint;
- verification output includes root/targets versions.

Fixed vectors (checked into `test/vectors/trust-root/`):

- root v1/v2, targets, snapshot, timestamp JSON;
- Ed25519 signatures and key IDs;
- expected accept/reject outcomes;
- a deliberately expired and a deliberately rolled-back fixture.

Fuzzing (later, P2):

- metadata JSON parser, canonicalization, signature verification, update path.

## 11. Alternatives considered

| Alternative | Why not |
| --- | --- |
| Full TUF client | Adds a dependency or a large reimplementation; spec surface exceeds current need |
| Sigstore TUF root only | Covers Rekor log keys but not approver/witness registries or policy |
| Pin keys directly in each manifest | Makes receipts non-portable and cannot rotate/revoke old ones |
| Git commit signatures only | Proves who committed, not a threshold policy; no anti-rollback/expiry |
| Keep TOFU + docs | Fails the security goal; first fetch remains the weak link |
| Rely on online Rekor only | No offline verification, no policy for approvers/witnesses |

## 12. Proposed decisions (2026-12-13)

The maintainer has reviewed the open questions and proposes the following for
v0.2.0. These are decisions in principle, subject to security review and the
implementation acceptance tests.

| # | Decision | Consequence |
| --- | --- | --- |
| D1 | **Threshold-capable format, 1-of-1 operation initially.** The metadata format supports 1..N thresholds; v0.2.0 operates a single offline root key, clearly documented as a solo-maintainer bootstrap. 2-of-3 becomes the target before v1.0, once independent key holders exist. | Implemented + rehearsed in v0.2.3 (`scripts/rotate-trust-root.mjs`, 1-of-1 → 2-of-3; production still 1-of-1 pending custodians) |
| D2 | **Staging first, production in v0.2.1.** v0.2.0 implemented both pin environments; v0.2.1 performed the production key ceremony and flipped the release gate. | Implemented: production logID c0d23d6a… pinned after API + Sigstore TUF verification |
| D3 | **Automate timestamp only.** A dedicated short-lived timestamp key lives in a protected CI environment and refreshes metadata on a schedule; root, targets and snapshot keys stay offline/manual. | Implemented in v0.2.2 via `trust-timestamp` workflow + `POD_TRUST_TIMESTAMP_KEY`; opens a PR, never pushes to main |
| D4 | **Metadata in git under `trust/`.** Signed metadata is reviewed via PRs and protected by branch rules; transport security is not relied upon. A separate signed repository is deferred. | Reviewable, auditable, no new infrastructure |

Remaining open questions (to resolve during implementation):

1. **Registry retention** — how long must old approver/witness registries be
   kept to verify historical receipts? Proposed default: keep retired register
   snapshots for the receipt-retention window (initially 2 years).
2. **Manifest binding** — should a future `podVersion 0.2` embed a trust-root
   digest, or is external policy sufficient? Proposed: external policy for
   0.2.0; revisit after the independent verifier vectors exist.
3. **Witness network** — R2 remains partially open until a networked witness or
   gossip design exists; a separate RFC is expected.
4. **Key custody details** — the exact offline machine/backup procedure and
   whether a hardware token is used for root signing; to be documented in
   `docs/trust-root.md` during Phase 2.

## 13. Implementation plan

| Phase | Deliverable | Acceptance |
| --- | --- | --- |
| 1 | RFC review + fixed vectors | Security review sign-off; vectors in repo |
| 2 | `src/core/trustroot.mjs`: parse, verify, update, cache | Unit tests for rotation/rollback/expiry |
| 3 | CLI bootstrap/update/show + verification integration | CLI e2e; legacy pin migration |
| 4 | Registry/policy binding and production pin policy | Release workflow verifies full trust chain |
| 5 | Docs: `docs/trust-root.md`, threat model/SECURITY/ARCHITECTURE updates | Threat model residual register updated |
| 6 | v0.2.0 release receipt + tag | Trust root committed with the release proof |

Suggested sequencing: Phase 1 now; Phases 2–3 in v0.2.0; Phase 4–5 before tagging
v0.2.0; production Rekor pin can ship in v0.2.1 if the key-review ceremony is
not ready.

## 14. References

- [The Update Framework specification](https://theupdateframework.github.io/specification/latest/)
- [Sigstore TUF trust root](https://docs.sigstore.dev/about/trust/)
- [Rekor](https://docs.sigstore.dev/logging/overview/)
- [RFC 6962: Certificate Transparency](https://www.rfc-editor.org/rfc/rfc6962)
- [in-toto](https://in-toto.io/) / [SLSA](https://slsa.dev/)
- [PoD-lite manifest spec](../MANIFEST.md)
- [PoD-lite threat model](../THREAT-MODEL.md)
- [PoD-lite architecture](../ARCHITECTURE.md)
- [PoD-lite release checklist](../RELEASE.md)
