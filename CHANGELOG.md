# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The package version (`pod-lite`), the manifest format version (`podVersion`),
the DSH plugin version and the Rekor anchor record version are separate version
lines; see [docs/MANIFEST.md](docs/MANIFEST.md).

## [Unreleased]

### Added

- Open-source project shell: MIT [`LICENSE`](LICENSE), [`CONTRIBUTING.md`](CONTRIBUTING.md),
  [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), [`SECURITY.md`](SECURITY.md) and
  this changelog.
- English [`README.md`](README.md) as the source language plus a
  [`README.zh-CN.md`](README.zh-CN.md) Simplified Chinese translation,
  cross-linked from both files.
- [`docs/MANIFEST.md`](docs/MANIFEST.md): formal PoD manifest v0.1
  specification — field reference, canonical JSON, content addressing,
  signature construction, verification steps, versioning and compatibility
  policy.
- [`docs/i18n.md`](docs/i18n.md): source-language policy, translation
  workflow, and fallback rules for docs, DSH plugin locales and the review page.
- Localized HTML review pages: `pod-lite render --lang en|zh` renders the
  English or Simplified Chinese UI (English is the default; `zh` sets
  `lang="zh-CN"`), while the manifest content stays language-neutral.
- Zero-dependency syntax and JSON checks wired as `npm run lint`
  (`scripts/check-syntax.mjs`).
- Editor and repository hygiene: [`.editorconfig`](.editorconfig),
  [`.gitattributes`](.gitattributes), [`.nvmrc`](.nvmrc).
- GitHub community files: bug and feature issue forms, a pull request template,
  a maintainer [`CODEOWNERS`](.github/CODEOWNERS) placeholder, and weekly
  [Dependabot](.github/dependabot.yml) updates for GitHub Actions and npm.

### Changed

- Documented that the Ed25519 signature covers the canonical manifest payload
  without `signer`, and that the review page defaults to English with
  Simplified Chinese available through `--lang zh`.
- CLI command renamed from `pod` to `pod-lite` (binary, help text, messages and
  docs) to avoid colliding with CocoaPods' `pod`; receipt `id` values still use
  the `pod:` prefix.

### Security

- [`SECURITY.md`](SECURITY.md) documents private GitHub Security Advisories
  reporting, response targets, the security scope and key-compromise runbooks
  for receipt, Rekor anchor, approver and witness keys.
- CI hardening: workflow actions pinned to commit SHAs, read-only default token
  permissions, no persisted checkout credentials, workflow inputs passed
  through environment variables, release anchoring in a protected `release`
  environment, and broader `.gitignore` coverage for `.pod/` state and key
  files.

## [0.1.0] - 2026-12-13

Initial public release.

### Added

- **Manifest v0.1 and JSON Schema** ([`schema/manifest.schema.json`](schema/manifest.schema.json)):
  14 required fields (task, agent, workspace, diff, commands, artifacts, checks,
  approvals, cost, environment, signer, plus version/id/timestamp) and optional
  `tools`, `note` and `links`.
- **Ed25519 signatures and content addressing**: `pod:sha256` ids over canonical
  JSON, signatures over the canonical payload, tamper detection that reports
  each failed item, and self-contained public keys so receipts verify without
  the issuing platform.
- **CLI** (`pod-lite`): `init`, `record`, `check`, `note`, `seal`, `verify`,
  `render`, `anchor`, `anchor-verify`, `trust`, `witness`, `keygen`, `approve`,
  `approvals`, `status`, `schema`, `demo` and `help`; zero runtime dependencies,
  Node.js >= 20, with Windows, macOS and Linux support.
- **Command evidence and replay**: stdout/stderr SHA-256 plus bounded previews,
  exit codes and durations; `pod-lite verify --replay` re-runs `replayable` commands
  and compares results.
- **DSH session-evidence plugin**: a Host-only bundle that captures
  `tool_call` / `tool_result` / `usage` / `turn_end` evidence into
  `<workspace>/.pod/events.jsonl`; hash-first, bounded previews, no model
  requests, no tool registration; English and Simplified Chinese plugin
  metadata (`plugin/locale/en.json`, `plugin/locale/zh.json`).
- **HTML review page**: a self-contained, offline-friendly review of checks,
  commands, artifacts, diff, approvals, anchor and witness status — no external
  assets and no scripts.
- **Sigstore / Rekor anchoring**: `hashedrekord` entries signed by an independent
  ECDSA P-256 anchor key, with verification of the entry digest, SET, signed
  checkpoint and RFC 6962 Merkle inclusion proof, plus optional online re-query.
- **Rekor log-key pinning**: TOFU pinning of the log public key per URL
  (`.pod/trust/rekor.json`) and `--require-pinned-log` enforcement as a
  lightweight stand-in for the Sigstore TUF root.
- **Independent witness co-signatures**: checkpoint co-signing with a registry
  of witness public keys and configurable thresholds
  (`--require-witness --witness-threshold N`).
- **Multi-signature approval chains**: threshold and required-role policies,
  prev-signature hash linking and a policy hash that prevents reordering,
  insertion, transplanting and silent threshold downgrades.
- **CI templates**: [`docs/CI.md`](docs/CI.md) and
  [`.github/workflows/pod.yml`](.github/workflows/pod.yml) for tests, committed
  receipt verification, release anchoring and witness gating.
- **Test suite** (`node test/pod.test.mjs`): canonicalization, signing,
  seal/verify, tamper detection, replay, rendering, DSH plugin contract, RFC 6962
  inclusion proofs, Rekor SET/checkpoint verification, approvals, trust pinning,
  witness co-signatures and CLI end-to-end tests.

### Security

- Private keys are written with mode `0600`, excluded by `.gitignore`, and
  artifact collection explicitly refuses to hash `.pod/keys` material.
- `pod-lite seal` verifies the configured key fingerprint before signing.
- Evidence capture stores hashes plus bounded previews instead of full payloads.
