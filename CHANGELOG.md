# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The package version (`pod-lite`), the manifest format version (`podVersion`),
the DSH plugin version and the Rekor anchor record version are separate version
lines; see [docs/MANIFEST.md](docs/MANIFEST.md).

## [Unreleased]

## [0.2.3] - 2026-12-15

### Added

- `scripts/rotate-trust-root.mjs`: cross-signed root rotation (old root
  threshold **and** new root threshold); supports 1-of-1 → 2-of-3 and preserves
  unchanged targets/snapshot/timestamp files.
- Public `verifyRootUpdate` API for verifying root rotation metadata.
- [`docs/rehearsals/2026-12-15-root-rotation.md`](docs/rehearsals/2026-12-15-root-rotation.md):
  successful disposable-key rehearsal of root v1 (1-of-1) → root v2 (2-of-3),
  including cached-client upgrade and rollback rejection.
- Two additional trust-root tests: cross-sign threshold enforcement and
  cached-root v1 → v2 upgrade / rollback (9 trust-root tests total; 24 overall).

### Changed

- Root rotation runbook added to [TRUST-ROOT.md](docs/TRUST-ROOT.md).
- Package version bumped to `0.2.3`; production trust root remains v1 (1-of-1)
  and targets v2 / timestamp v2.

## [0.2.2] - 2026-12-15

### Added

- **Automated timestamp refresh**: `scripts/refresh-timestamp.mjs` re-signs
  `trust/timestamp.json` with a higher version and a bounded expiry after
  verifying root/targets/snapshot and hash bindings.
- `.github/workflows/trust-timestamp.yml`: monthly check plus manual dispatch;
  refreshes only when the timestamp has less than 45 days remaining (or when
  forced for a drill), verifies the result, and opens a pull request instead of
  pushing to `main`.
- Only the timestamp role key is stored as the `POD_TRUST_TIMESTAMP_KEY`
  Actions secret; root, targets and snapshot keys remain offline.

### Changed

- New timestamp window is 90 days, capped by the root and snapshot expiry;
  refresh runs through the normal PR/required-check flow.
- Package version bumped to `0.2.2`; trust metadata remains root v1 / targets
  v2 / snapshot v2 / timestamp v2.

## [0.2.1] - 2026-12-15

### Added

- **Production Rekor pin** in signed targets metadata
  (`c0d23d6ad406973f9559f3ba2d1ca01f84147d8ffc5b8445c224f98b9591801d`,
  `https://rekor.sigstore.dev`). The key file hash
  (`dce5ef715502ec9f3cdfd11f8cc384b31a6141023d3e7595e9908a81cb6241bd`) was
  verified against both the Rekor API and the Sigstore TUF `rekor.pub` target.
- Release receipts are anchored to production Rekor and release verification
  requires `--require-production-log` together with the signed trust root.
- Release workflow automatically attaches the committed `trust/` metadata
  (root, targets, snapshot, timestamp, fingerprint) as release assets.
- Trust metadata targets now pin both staging and production pins with
  `release.requireEnvironment: production`.

### Changed

- Targets/snapshot/timestamp versions bumped to 2; root version and
  fingerprint are unchanged. Timestamp expiry refreshed.
- Package version bumped to `0.2.1`; the receipt manifest format stays
  `podVersion 0.1`.

## [0.2.0] - 2026-12-13

### Added

- **Signed trust metadata** under `trust/`: root, targets, snapshot and
  timestamp documents with Ed25519 role signatures, thresholds, expiry,
  snapshot hash binding and anti-rollback versions.
- `src/core/trustroot.mjs`: metadata signing/verification, fingerprint
  bootstrap, trusted cache, rollback/expiry checks, Rekor pin selection by
  `logId`/environment and registry hash verification.
- `pod-lite trust fingerprint|bootstrap|update|info|keygen|sign` commands.
- `pod-lite verify --require-trust-root --trust-dir trust --trust-fingerprint
  <sha256:...>` and `--require-production-log`.
- `pod-lite anchor --environment staging|production`.
- [`docs/TRUST-ROOT.md`](docs/TRUST-ROOT.md): operator guide, current
  fingerprint, key custody and rotation.
- [`schema/trust.schema.json`](schema/trust.schema.json): trust metadata schema.
- `scripts/build-trust-root.mjs`: rebuild signed metadata from offline keys.
- Seven offline trust-root tests (signature thresholds, expiry, tamper,
  bootstrap fingerprint, rollback, pins, registry hashes); `npm test` now runs
  both suites.

### Changed

- Release and CI workflows verify committed trust metadata and, when present,
  require the trust root for the release receipt.
- Package version bumped to `0.2.0`; the receipt manifest format stays
  `podVersion 0.1`.

### Security

- The Rekor log pin, approver registry and witness registry are now authorized
  by signed targets metadata instead of a bare committed pin file. First-use
  bootstrap requires an out-of-band root fingerprint; metadata versions and
  expiry are enforced.
- v0.2.0 still uses a 1-of-1 root and staging Rekor for release receipts;
  2-of-3 custody and production pinning are scheduled for v0.2.1.

## [0.1.7] - 2026-12-13

### Added

- [`docs/FAQ.md`](docs/FAQ.md): adoption, privacy, key-management, offline
  verification, SLSA/in-toto relationship and limitations.
- [`docs/COMPARISON.md`](docs/COMPARISON.md): where PoD-lite fits relative to
  logs, signed git commits, in-toto/SLSA provenance and Sigstore cosign.
- [`docs/rfcs/0001-trust-root.md`](docs/rfcs/0001-trust-root.md): draft RFC for
  TUF-style trust metadata, key rotation and production Rekor pinning, with
  proposed decisions for v0.2.0.
- README badges for CI, CodeQL, latest release and license.
- `npm run release:notes` / `scripts/release-notes.mjs`: release workflow can
  publish notes from the `CHANGELOG.md` section for the tagged version instead
  of only generated commit notes.

### Changed

- Release workflow extracts the matching CHANGELOG section before creating the
  GitHub Release and falls back to generated notes when the section is missing.
- Package version bumped to `0.1.7`; the manifest format stays `podVersion 0.1`.

## [0.1.6] - 2026-12-13

### Fixed

- Release proof attachments now use unique asset names
  (`pod-manifest-*`, `pod-anchor-*`, `pod-approval-*`, `pod-trust-*`,
  `pod-witnesses-registry.json`, `pod-approvers-registry.json`). Manifests,
  anchors and approvals share the same short-id filename, which made
  `gh release upload --clobber` fail mid-upload with HTTP 404 after the first
  duplicate. The release workflow now stages renamed copies and also attaches
  the approver registry.
- Regenerated the committed repo-root release receipt against the fixed
  release workflow.

## [0.1.5] - 2026-12-13

### Changed

- Updated CI actions through grouped Dependabot PRs: `actions/checkout` v7.0.1,
  `actions/setup-node` v7.2.0, `actions/upload-artifact` v7.0.2 and
  `github/codeql-action` v4.39.6 (init and analyze kept in lockstep).
- Regenerated the committed repo-root release receipt against the merged tree
  so the tag-driven release workflow verifies and attaches it.

### Fixed

- CodeQL no longer mixes action versions after a Dependabot update: the
  `codeql-action` dependency group upgrades `init` and `analyze` together.

## [0.1.4] - 2026-12-13

### Added

- A repo-root release receipt committed under `.pod/` (manifest, Rekor anchor,
  approvals, trust pin, witness registry and review page) so the tag-driven
  release workflow can verify and attach the delivery proof automatically.

### Fixed

- Group `github/codeql-action/*` updates together in Dependabot. Splitting
  `init` and `analyze` into separate PRs produced a mixed v3/v4 workflow and
  failed CodeQL with "Loaded a configuration file for version ..., but running
  version ...". Action majors outside CodeQL are grouped into one PR as well.

## [0.1.3] - 2026-12-13

### Added

- `examples/github-actions/`: a consumer-repository PR gate that verifies
  committed receipts and an optional anchor/witness release pattern.
- `examples/dsh-plugin/`: install/config/privacy notes and a capture → seal →
  verify walkthrough for the DSH evidence plugin.
- [`docs/RELEASE.md`](docs/RELEASE.md): the M1 go-live checklist — owner/contact
  replacement, GitHub settings, first CI, release receipt, tag publishing and
  npm deferral.
- `npm run release:prepare`: fills `<owner>`, CODEOWNERS, Code of Conduct
  contact and npm repository metadata from a GitHub owner/repo.
- `npm run release:check`: fails on unresolved release placeholders or missing
  package repository metadata; the release workflow runs it before publishing.

### Changed

- Package version bumped to `0.1.3`; the manifest format stays `podVersion 0.1`.

## [0.1.2] - 2026-12-13

### Added

- [`docs/API.md`](docs/API.md): curated public, read-only API for verifiers
  (manifest/loading, artifact hashing, Rekor anchor/SET/checkpoint/inclusion,
  approvals, witnesses, trust pins, rendering) with a stability policy.
- `pod-lite/experimental`: producer-side helpers moved out of the package root
  and explicitly marked unstable; `pod-lite/schema/manifest.schema.json` is
  exported for external validators.
- `npm run test:coverage` (Node built-in coverage) wired into the Node 22 CI leg.
- `test/live/`: opt-in live Rekor anchoring test and real DSH capture-log
  validation, gated by `POD_LIVE_REKOR` / `POD_LIVE_EVENTS_FILE`.
- Public-API shape test that fails if producer internals leak into the root
  export or a documented export disappears.

### Changed

- Review page timestamps are explicitly rendered as **UTC** (`Time (UTC)`
  headers and a UTC footer note) so sealed/approval/witness times are not
  confused with local time.
- Package version bumped to `0.1.2`; the manifest format stays `podVersion 0.1`.

## [0.1.1] - 2026-12-13

### Added

- [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md): assets, actors, trust
  boundaries, a threat catalogue with implemented mitigations and residual
  risks, attack-surface inventory, security assumptions and a residual-risk
  register.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): component map, persistent
  state, key hierarchy, seal/verify/anchor/approve/witness/render lifecycle,
  design decisions, concurrency behavior, extension points and known
  constraints.
- [`.github/workflows/release.yml`](.github/workflows/release.yml): tag-driven
  release gate that validates the tag against `package.json`, runs lint and
  tests, verifies committed receipts, creates the GitHub Release, and attaches
  committed proof files when present.

### Changed

- Package version bumped to `0.1.1`; the manifest format stays `podVersion 0.1`.
- README and security docs link to the threat model and architecture document.

## [0.1.0] - 2026-12-13

Initial public release.

### Added

- **Manifest v0.1 and JSON Schema**
  ([`schema/manifest.schema.json`](schema/manifest.schema.json)): 14 required
  fields (task, agent, workspace, diff, commands, artifacts, checks, approvals,
  cost, environment, signer, plus version/id/timestamp) and optional `tools`,
  `note` and `links`.
- **Ed25519 signatures and content addressing**: `pod:sha256` ids over canonical
  JSON, signatures over the canonical payload, tamper detection that reports
  each failed item, and self-contained public keys so receipts verify without
  the issuing platform.
- **CLI** (`pod-lite`): `init`, `record`, `check`, `note`, `seal`, `verify`,
  `render`, `anchor`, `anchor-verify`, `trust`, `witness`, `keygen`, `approve`,
  `approvals`, `status`, `schema`, `demo` and `help`; zero runtime dependencies,
  Node.js >= 20, with Windows, macOS and Linux support.
- **Command evidence and replay**: stdout/stderr SHA-256 plus bounded previews,
  exit codes and durations; `pod-lite verify --replay` re-runs `replayable`
  commands and compares results.
- **DSH session-evidence plugin**: a Host-only bundle that captures
  `tool_call` / `tool_result` / `usage` / `turn_end` evidence into
  `<workspace>/.pod/events.jsonl`; hash-first, bounded previews, no model
  requests, no tool registration; English and Simplified Chinese plugin
  metadata (`plugin/locale/en.json`, `plugin/locale/zh.json`).
- **HTML review page**: a self-contained, offline-friendly review of checks,
  commands, artifacts, diff, approvals, anchor and witness status — no external
  assets and no scripts. `pod-lite render --lang en|zh` selects English (default)
  or Simplified Chinese.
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
- **CI templates**: [`docs/CI.md`](docs/CI.md),
  [`.github/workflows/pod.yml`](.github/workflows/pod.yml) (test matrix, committed
  receipt verification, opt-in anchoring/witness with guarded secrets) and
  [`.github/workflows/codeql.yml`](.github/workflows/codeql.yml).
- **Test suite** (`node test/pod.test.mjs`): canonicalization, signing,
  seal/verify, tamper detection, replay, rendering/i18n, DSH plugin contract,
  RFC 6962 inclusion proofs, Rekor SET/checkpoint verification, approvals, trust
  pinning, witness co-signatures and CLI end-to-end tests.
- **Open-source shell**: MIT [`LICENSE`](LICENSE),
  [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md),
  [`SECURITY.md`](SECURITY.md), this changelog, English
  [`README.md`](README.md) as the source language plus
  [`README.zh-CN.md`](README.zh-CN.md), [`docs/MANIFEST.md`](docs/MANIFEST.md),
  [`docs/i18n.md`](docs/i18n.md), editor/repository hygiene
  ([`.editorconfig`](.editorconfig), [`.gitattributes`](.gitattributes),
  [`.nvmrc`](.nvmrc)), issue/PR templates, `CODEOWNERS` and Dependabot.
- **Tooling**: zero-dependency syntax and JSON checks wired as `npm run lint`
  (`scripts/check-syntax.mjs`), and 14 offline tests.

### Changed

- CLI command renamed from `pod` to `pod-lite` (binary, help text, messages and
  docs) to avoid colliding with CocoaPods' `pod`; receipt `id` values still use
  the `pod:` prefix.
- Documented that the Ed25519 signature covers the canonical manifest payload
  without `signer`, and that the review page defaults to English with
  Simplified Chinese available through `--lang zh`.

### Security

- [`SECURITY.md`](SECURITY.md) documents private GitHub Security Advisories
  reporting, response targets, the security scope and key-compromise runbooks
  for receipt, Rekor anchor, approver and witness keys.
- CI hardening: workflow actions pinned to commit SHAs, read-only default token
  permissions, no persisted checkout credentials, workflow inputs passed
  through environment variables, release anchoring in a protected `release`
  environment, and broader `.gitignore` coverage for `.pod/` state and key
  files.
- Private keys are written with mode `0600`, excluded by `.gitignore`, and
  artifact collection explicitly refuses to hash `.pod/keys` material.
- `pod-lite seal` verifies the configured key fingerprint before signing.
- Evidence capture stores hashes plus bounded previews instead of full payloads.
