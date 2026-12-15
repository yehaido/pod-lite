# PoD-lite FAQ

Short answers for people evaluating PoD-lite. For the full design see
[ARCHITECTURE.md](ARCHITECTURE.md), [MANIFEST.md](MANIFEST.md) and
[THREAT-MODEL.md](THREAT-MODEL.md).

## What is PoD-lite, in one sentence?

A signed, content-addressed receipt that records what an agent delivered
(artifacts, commands, checks, approvals, environment) and can be verified later
offline, optionally anchored in a transparency log.

## Is this just logging/observability?

No. Logs are mutable, centralized and usually trusted because they are on the
vendor's server. A PoD receipt is a portable object whose id, signature and
artifact hashes let an independent verifier prove it was not changed. The
receipt can include evidence, but the point is the proof, not the dashboard.

## How is it different from a git commit?

A git commit proves a tree at a point in time if you trust the repository's
history and signatures. A PoD receipt additionally records:

- every listed artifact hash, including files outside git;
- command line, exit code, duration and output hashes;
- checks and their evidence;
- human approvals and policy;
- optionally, a public transparency-log entry and independent witness
  co-signatures.

You can use both: commit the code, deliver the receipt.

## Do I need Sigstore/Rekor?

No. The receipt and its Ed25519 signature verify offline. Rekor anchoring,
log-key pinning and witness co-signatures are optional layers. For a serious
release gate we recommended enabling them, but a local prototype can start with
`seal` + `verify` only.

## Does it upload my source code or prompts?

No. It stores hashes and bounded previews. Previews can still contain sensitive
text, so:

- keep `.pod/events.jsonl` private (it is gitignored by default);
- set the plugin's `maxPreviewBytes` to a small value or `0`;
- disable capture on repositories where raw evidence must not be stored.

Anchors publish manifest metadata (paths, hashes, approvals) to a public log by
design; do not anchor manifests that contain secrets in free-text fields.

## Can I verify offline?

Yes. `pod-lite verify latest` needs only the manifest, sidecars, registries and
(if used) the pinned Rekor log key. `--online` is an optional re-query to Rekor.
Release gates can require online verification, but the baseline is offline.

## What happens if Rekor is down?

Anchoring fails cleanly and can be retried; verification without `--online`
still works. If you require `--online`, a network failure is reported as a
failed check, never as success.

## Why use Rekor instead of my own database?

Rekor is an append-only public log with signed checkpoints and inclusion proofs.
It gives ordering and public accountability that a private database cannot,
without requiring the verifier to trust the producer. It is optional because not
every delivery needs public commitment.

## How does this relate to SLSA or in-toto?

They solve adjacent problems. SLSA/in-toto describe build provenance and supply
chain policy; PoD-lite focuses on the **agent delivery** object: what the agent
changed, which commands/tests ran, what a human approved. They can be combined.
We would not claim PoD-lite is a replacement for SLSA; the positioning
"SLSA-style provenance for agent deliveries" is an analogy, not a conformance
claim.

## Is it production-ready?

v0.2.x is usable and has end-to-end tests, threat modelling, signed trust
metadata and a release gate.
Read the [threat model](THREAT-MODEL.md) for residual risks. Known limitations:

- Rekor log pins are authorized by signed trust metadata
  ([TRUST-ROOT.md](TRUST-ROOT.md)); the root is currently 1-of-1 (solo
  maintainer) and production pinning is active since v0.2.1;
- no networked witness service yet;
- timestamp freshness is refreshed automatically by a monthly workflow PR; root,
  targets and snapshot rotation remain manual, and 2-of-3 custody is still open;
- `--replay` executes recorded commands and is not a sandbox.

## Which keys exist?

| Key | Purpose | Where |
| --- | --- | --- |
| receipt Ed25519 | signs the manifest | `.pod/keys/ed25519.pem` (secret) |
| Rekor anchor ECDSA P-256 | signs `hashedrekord` bytes | `.pod/keys/rekor-anchor.pem` (secret) |
| approver Ed25519 | signs approval chain entries | `.pod/approvers/<name>.pem` (secret) |
| witness Ed25519 | co-signs checkpoints | `.pod/witnesses/<name>.pem` (secret) |
| log key (external) | Rekor log identity | pinned in `.pod/trust/rekor.json` |

Never commit keys or `.pod/events.jsonl`.

## Does it work on Windows/macOS?

The CLI uses Node.js built-ins only and the project tests on Windows during
development. CI currently runs the test matrix on Ubuntu; a Windows/macOS matrix
is planned. If you hit a platform issue, open an issue with the OS/Node version.

## Can I install it from npm?

Not yet. The package is `private: true` and distributed from GitHub source while
the npm publishing/provenance decision is pending. Use `npm link` or clone the
repository.

## How do I adopt it in CI?

See [`examples/github-actions/`](../examples/github-actions/): verify committed
receipts on PRs, and anchor release receipts with repository secrets. For the
full release process see [RELEASE.md](RELEASE.md) and [CI.md](CI.md).

## What if files change after sealing?

The receipt is a snapshot. Changing files makes artifact verification fail;
seal a new receipt. The old receipt remains valid for the old snapshot, which is
the point of content addressing.

## How do I report a security issue?

Use GitHub private vulnerability reporting as described in
[SECURITY.md](../SECURITY.md). Do not open a public issue.

## Where are the limitations documented?

- [THREAT-MODEL.md](THREAT-MODEL.md): adversaries, mitigations, residual risks.
- [ARCHITECTURE.md](ARCHITECTURE.md): components, state, design decisions.
- [RFC-0001](rfcs/0001-trust-root.md): trust root, rotation and production Rekor
  pinning design (implemented in v0.2.0/v0.2.1).
