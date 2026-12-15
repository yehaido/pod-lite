# PoD-lite — Proof of Delivery for Agent work

**A tamper-evident delivery receipt for every agent task.**

[![CI](https://github.com/yehaido/pod-lite/actions/workflows/pod.yml/badge.svg)](https://github.com/yehaido/pod-lite/actions/workflows/pod.yml)
[![CodeQL](https://github.com/yehaido/pod-lite/actions/workflows/codeql.yml/badge.svg)](https://github.com/yehaido/pod-lite/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/yehaido/pod-lite?display_name=tag&sort=semver)](https://github.com/yehaido/pod-lite/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

When an agent says "done", what exactly was delivered? Which commands ran, in
which environment, with which test evidence, and what did a human approve?
PoD-lite seals that evidence into a signed manifest, produces a self-contained
HTML review page, and can anchor the receipt in a Sigstore Rekor transparency
log plus require multi-signature approvals and independent witness
co-signatures.

> Positioning: **SLSA provenance for agent deliveries** — it produces proofs,
> not just logs.

**Languages:** English · [简体中文](README.zh-CN.md)

**Deep dives:** [Architecture](docs/ARCHITECTURE.md) ·
[Threat model](docs/THREAT-MODEL.md) · [Manifest spec](docs/MANIFEST.md) ·
[API reference](docs/API.md) · [CI guide](docs/CI.md) ·
[Release checklist](docs/RELEASE.md) ·
[Trust root](docs/TRUST-ROOT.md) · [FAQ](docs/FAQ.md) ·
[Comparison](docs/COMPARISON.md) · [RFCs](docs/rfcs/README.md)

## What it proves — and what it does not

**Proven by verification:**
- the receipt has not changed since it was sealed (content-addressed id + ed25519 signature);
- every listed artifact was exactly those bytes (per-file sha256);
- which commands ran, their exit codes, duration and stdout/stderr hashes;
- which checks passed/failed and who approved what;
- optionally: a Rekor transparency-log entry exists for the manifest hash, with a
  verified SET, checkpoint signature and Merkle inclusion proof, against a
  pinned log key;
- optionally: independent witnesses co-signed the Rekor checkpoint, and a
  multi-signature policy (`threshold` + required roles) was satisfied;
- optionally: the Rekor log pin, approver registry and witness registry are
  authorized by a signed trust root (v0.2+); release gates require it;
- commands marked `replayable` can be re-run and compared.

**Not proven:**
- code quality, security, or business correctness;
- that the signer identity is a human (the signature only binds a key);
- that files outside the artifact list were unchanged;
- that tests cover every risk. A receipt is the **start** of review, not the end.

## Install (GitHub-first)

PoD-lite is distributed from source while it is pre-npm. Node **>= 20** is
required; there are **zero runtime dependencies**.

```bash
git clone https://github.com/yehaido/pod-lite.git
cd pod-lite
npm test                        # 22 tests, offline
npm run test:coverage           # Node 22 coverage report
POD_LIVE_REKOR=1 npm run test:live   # optional live Rekor staging test
node src/cli.mjs demo           # end-to-end demo receipt + review page
npm link                        # optional: makes `pod-lite` available on PATH
```

> The package is intentionally `private: true` for the GitHub-only release.
> The CLI is named `pod-lite` (not `pod`) to avoid colliding with CocoaPods'
> `pod` command and the existing npm package `pod`. npm publishing is a later
> release decision; see CONTRIBUTING.md and docs/CI.md.

## 30-second tour

```bash
pod-lite init --title "Fix idempotency of payment callback" --agent claude-code --model opus
pod-lite check --name "unit tests" -- npm test
pod-lite record --replayable -- node scripts/smoke.mjs
pod-lite note --kind approval --action "allow merge" --by alice --scope merge
pod-lite seal --artifact src --artifact README.md
pod-lite verify latest --replay
pod-lite render latest                 # self-contained HTML review page
```

Without `npm link`, replace `pod-lite` with `node src/cli.mjs`.

### Commands

| Command | Purpose |
| --- | --- |
| `pod-lite init` | initialise `.pod/` (config + ed25519 key) |
| `pod-lite record -- <cmd>` | run and record a command (hashes + bounded preview) |
| `pod-lite check --name <n> -- <cmd>` | record a command as a pass/fail check |
| `pod-lite note --kind approval ...` | record a human approval event |
| `pod-lite seal [--artifact <p>]...` | build and sign the manifest |
| `pod-lite verify [latest\|<file>] [--replay] [--strict]` | verify signature, id, artifact hashes, optionally replay |
| `pod-lite render [latest\|<file>] [--lang en\|zh]` | generate the review page |
| `pod-lite anchor [latest\|<file>] [--staging] [--url <rekor>] [--pin]` | submit the manifest hash to Rekor |
| `pod-lite anchor-verify [latest\|<file>] [--online]` | verify Rekor entry, SET, checkpoint and inclusion proof |
| `pod-lite trust pin --url <rekor>` / `pod-lite trust show` | pin the trusted Rekor log key |
| `pod-lite trust fingerprint/bootstrap/update/info` | manage signed trust metadata (v0.2+) |
| `pod-lite witness keygen/sign/verify` | independent checkpoint co-signatures |
| `pod-lite keygen/approve/approvals` | multi-signature approval chain |
| `pod-lite status` / `pod-lite schema` / `pod-lite demo` | status, schema path, demo |

## Manifest v0.1

See [`schema/manifest.schema.json`](schema/manifest.schema.json) and
[`docs/MANIFEST.md`](docs/MANIFEST.md). Fourteen required fields cover: task,
agent, workspace, diff, commands, tools (optional plugin evidence), artifacts,
checks, approvals, cost, environment, and the ed25519 signer.

`id` is the sha256 of the canonical unsigned payload; the signature covers that
payload. Change one byte and both the id and signature fail verification.

## DSH plugin: automatic session evidence

[`plugin/`](plugin/) is a Host-only DeepSeek Harness bundle (`engines.dsh:
^0.3.0-rc.1`). It records tool calls/results (hashes + bounded previews), token
usage and turn endings as JSONL into `<workspace>/.pod/events.jsonl`, which
`pod-lite seal` consumes.

Install from DSH: **Plugins → Add plugin → select the local `plugin/`
directory**. Privacy: raw payloads are hashed, only previews are stored; tool
arguments can still contain sensitive text, so keep `.pod/` out of version
control (templates are in `.gitignore`).

## Sigstore / Rekor anchoring

`pod-lite anchor` submits a Rekor `hashedrekord` entry: an independent ECDSA
P-256 anchor key signs the exact manifest bytes, and Rekor returns a public,
timestamped entry. Verification covers the entry digest, entry key, log key
binding, **SET**, **checkpoint signature**, **RFC 6962 inclusion proof**, and an
optional online re-query.

```bash
pod-lite anchor latest --staging          # staging log for tests
pod-lite anchor latest --pin              # production by default; pin the log key
pod-lite anchor-verify latest --online
pod-lite verify latest --online --require-anchor --require-pinned-log
```

Anchors are stored in `.pod/anchors/`. v0.1 pinned the log key in
`.pod/trust/rekor.json`; v0.2 adds signed metadata under `trust/`
(root/targets/snapshot/timestamp). A clean checkout can bootstrap from the
published root fingerprint and then `--require-trust-root` verifies the log pin,
registry hashes and anti-rollback versions. Release receipts are anchored to
production Rekor (`rekor.sigstore.dev`) since v0.2.1; local witness
co-signatures are supported today.

## Multi-signature approvals and witnesses

```bash
pod-lite init --threshold 2 --roles reviewer,maintainer --require-role maintainer
pod-lite keygen --name alice --role reviewer
pod-lite keygen --name bob --role maintainer
pod-lite approve latest --by alice --action "review passed" --scope merge
pod-lite approve latest --by bob --action "approve merge" --scope merge
pod-lite verify latest --require-approvals

pod-lite witness keygen --name w1 --role witness
pod-lite witness sign latest --by w1
pod-lite verify latest --require-witness --witness-threshold 1
```

Approval payloads bind the manifest hash, chain index, previous signature and
the policy hash, so entries cannot be reordered, moved to another receipt or
have the policy silently downgraded. Witnesses co-sign the Rekor checkpoint so
a single log cannot show different tree heads to different observers.

## CI

See [`docs/CI.md`](docs/CI.md) for PR gates, release anchoring, key handling and
a recommended hardening checklist. The included workflows verify committed
receipts, run the test matrix, and provide opt-in anchor/witness jobs guarded by
`POD_ANCHOR_KEY` / `POD_WITNESS_KEY` secrets.

Tags are the release boundary: [`release.yml`](.github/workflows/release.yml)
checks that the tag matches `package.json`, runs lint/tests, verifies a committed
release receipt when present, creates the GitHub Release and attaches the
committed proof files. Before tagging, run `npm run release:prepare -- --owner
<github-org-or-user> --contact <url>` and `npm run release:check`; the release
check fails while owner placeholders remain.

Examples for adopting PoD-lite live in [`examples/`](examples/):
GitHub Actions PR gating and DSH plugin capture.

## Security and privacy

- Never commit `.pod/keys/`, `.pod/approvers/*.pem` or `.pod/witnesses/*.pem`.
- Raw evidence previews may contain sensitive text; keep `.pod/events.jsonl` private.
- Security reports: see [`SECURITY.md`](SECURITY.md) — do not open a public issue.
- This is not a formal audit. Pin the log key, use independent witnesses, and
  read [`SECURITY.md`](SECURITY.md), the
  [threat model](docs/THREAT-MODEL.md) and the limitations in
  [`docs/CI.md`](docs/CI.md).

## Repository layout

```
src/                 CLI, renderer, core (canonical/hash/keys/manifest/rekor/trust/witness/approvals)
schema/              manifest v0.1 and trust metadata JSON Schemas
trust/               signed root/targets/snapshot/timestamp metadata (v0.2+)
plugin/              DSH Host bundle (session evidence capture)
examples/demo/       signed example receipt + review page
examples/github-actions/  consumer PR verification example
examples/dsh-plugin/      DSH plugin capture walkthrough
scripts/             syntax checks and DSH live-capture validator
test/                unit + end-to-end tests (14, offline)
docs/                architecture, threat model, manifest spec, trust root, CI, i18n
.github/             workflows, issue/PR templates, CODEOWNERS, dependabot
```

## Verification status

- `npm test`: **22 tests passing** (canonical JSON, signing, seal/verify,
  tamper detection, replay, rendering, DSH plugin contract, RFC 6962 proof,
  Rekor SET/checkpoint, approval chain, trust pinning, witness thresholds,
  trust metadata signatures/rotation/rollback, public-API shape, CLI).
- Public API stability is documented in [`docs/API.md`](docs/API.md); producer
  helpers live under `pod-lite/experimental`.
- Example receipt verifies offline: `node src/cli.mjs verify manifest.json --dir examples/demo`.
- Starting with v0.1.6, the repository commits its own repo-root release receipt
  under `.pod/`; the release workflow verifies it and attaches the proof files.
- Rekor staging anchoring has been exercised end-to-end: SET, checkpoint,
  inclusion proof, pinned log key and two witness co-signatures.
- The current reference receipt is a development artifact and is regenerated
  after release-facing changes; proof files are committed under `.pod/` only in
  deployments, never keys.

## License

MIT — see [`LICENSE`](LICENSE). "Sigstore" and "Rekor" are used descriptively;
this project is not affiliated with the Sigstore project.
