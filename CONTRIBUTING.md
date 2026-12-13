# Contributing to PoD-lite

PoD-lite turns agent work into **proof of delivery**: a signed, content-addressed
manifest that records what was delivered, which commands were run, which checks
passed, who approved what, and (optionally) a [Rekor](https://docs.sigstore.dev/logging/overview/)
transparency-log anchor plus independent witness signatures.

The project is deliberately small: a zero-dependency Node.js CLI, a v0.1 JSON
Schema, and a Host-only DSH plugin. Contributions that keep it small, auditable
and reproducible are very welcome — bug fixes, tests, docs, translations and
careful reviews.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- Search existing issues and pull requests. Duplicate effort is the most common
  reason a good patch sits unreviewed.
- Open an issue before starting a larger change: new CLI commands, manifest
  format changes, canonicalization, signature handling, Rekor trust, approvals
  or witness logic. Agreeing on the shape first saves rework.
- **Do not report security vulnerabilities in a public issue, pull request or
  discussion.** Follow [SECURITY.md](SECURITY.md).
- Never paste private keys, `.pod/events.jsonl` contents, or unredacted
  manifests from real projects into issues, pull requests or chat. Previews can
  contain sensitive text.

## Development environment

Requirements:

- **Node.js 20 or newer** (declared in `package.json` `engines`). CI runs the
  suite on Node.js 20, 22 and 24; [`.nvmrc`](.nvmrc) pins Node.js 22 for local
  development.
- Git.
- A POSIX shell is *not* required; the CLI and the test suite run on Windows,
  macOS and Linux.

There are **no runtime dependencies** — only Node.js built-in modules — so no
install step is needed. Do not add a package manager dependency just to run the
CLI or the tests.

```bash
node --version              # v20+ required, v22 recommended
git clone <your-fork-url> && cd pod
```

Line endings are normalized to LF by [`.gitattributes`](.gitattributes) and
formatting defaults live in [`.editorconfig`](.editorconfig). Please keep both
intact.

## Run the tests

```bash
node test/pod.test.mjs      # unit, end-to-end and plugin-contract tests
npm test                    # same command
npm run test:coverage       # Node 22 coverage report (informational)
npm run test:live           # opt-in live Rekor/DSH tests (skipped without env vars)
npm run lint                # zero-dependency syntax + JSON checks
node src/cli.mjs demo       # end-to-end demo in a fresh temporary directory

# verify the committed example receipt (run from the example directory)
cd examples/demo
node ../../src/cli.mjs verify manifest.json
cd ../..
```

All tests must pass before you open a pull request. The suite covers canonical
JSON, Ed25519 signing, seal/verify round-trips and tamper detection, replay,
HTML rendering, the DSH plugin contract, RFC 6962 inclusion proofs, Rekor
anchoring/pinning, multi-signature approvals, witness co-signatures, and CLI
end-to-end behavior. Add a test for every behavior change; a bug fix without a
regression test is usually sent back.

Tests create their own temporary directories. **Do not run `pod-lite init`,
`pod-lite seal`, `pod-lite anchor` or `pod-lite witness sign` in the repository
root** — those commands write a `.pod/` state directory and generate private
keys. Use `node src/cli.mjs demo` or a scratch directory instead. The installed
binary is named `pod-lite`; without `npm link`, run the CLI as
`node src/cli.mjs`.

## Repository layout

```text
LICENSE                     MIT license
README.md                   product overview and CLI reference
README.zh-CN.md             Simplified Chinese translation of the README
CHANGELOG.md                release history (Keep a Changelog)
docs/CI.md                  CI verification and release-anchoring guide
docs/MANIFEST.md            PoD manifest v0.1 specification
docs/i18n.md                language policy and translation workflow
schema/manifest.schema.json v0.1 JSON Schema (draft 2020-12)
src/cli.mjs                 CLI entry point and command implementations
src/index.mjs               programmatic exports
src/render.mjs              self-contained HTML review page
src/core/                   canonical JSON, hashing, keys, events, workspace
                            snapshots, manifests, Rekor, trust pins, witness,
                            approval chains
plugin/                     DSH Host bundle: session-evidence capture
test/pod.test.mjs           the whole test suite
examples/demo/              committed, verifiable sample receipt
scripts/                    maintenance and verification helpers
.github/workflows/pod.yml   CI: tests, committed-receipt verification, anchoring
```

## Making a change

1. Fork the repository and create a topic branch from `main`.
2. Keep the change focused: one logical change per pull request.
3. Write tests first or alongside the code.
4. Update the docs affected by the change, and add a `CHANGELOG.md` entry under
   `[Unreleased]`.
5. Run `node test/pod.test.mjs` and `npm run lint`.
6. Open a pull request using the [pull request template](.github/PULL_REQUEST_TEMPLATE.md).

Commit messages: use an imperative summary with an optional area prefix, for
example `plugin: bound preview bytes to maxPreviewBytes` or
`manifest: reject unknown podVersion in verify`. Reference the issue with
`Refs #123` / `Closes #123` where useful.

## Developer Certificate of Origin (DCO)

Every commit in a pull request must be signed off under the
[Developer Certificate of Origin 1.1](https://developercertificate.org/). There
is no CLA and no copyright assignment.

Use `git commit -s` to add the line automatically:

```text
Signed-off-by: Your Name <you@example.com>
```

The sign-off identity must be an identity you can be reached at and should match
the commit author. Maintainers may ask you to amend the commit history if a
sign-off is missing; pull requests are not merged without it.

## Manifest, schema and format changes

Manifest semantics are security-critical. Before changing anything under
`schema/`, `src/core/canonical.mjs`, `src/core/keys.mjs`, `src/core/manifest.mjs`,
`src/core/approvals.mjs`, `src/core/rekor.mjs`, `src/core/trust.mjs` or
`src/core/witness.mjs`, read [docs/MANIFEST.md](docs/MANIFEST.md).

- The v0.1 format is **frozen**: do not change the meaning of existing fields,
  the canonicalization rules, or the signed payload in place.
- Additive changes require a new `podVersion` (for example `0.2`) and a
  compatibility note explaining what changed, which versions can read which
  receipts, and why this is safe. The compatibility policy is documented in
  [docs/MANIFEST.md](docs/MANIFEST.md).
- Update the JSON Schema, the specification, the CHANGELOG and the tests
  together. A format change must ship with a test proving that existing v0.1
  receipts still verify.
- Never edit an already signed receipt to make it "fit" a new format. Sealed
  receipts are immutable; produce a new receipt instead.
- If you regenerate the committed example under `examples/demo/`, verify it with
  `node src/cli.mjs verify examples/demo/manifest.json --dir examples/demo` and
  do not commit its `.pod/` state or keys.

Security-sensitive paths (manifest format, keys, Rekor anchoring, trust pins,
approval chains, witness signatures, CI workflows) require review from the
maintainers listed in [`.github/CODEOWNERS`](.github/CODEOWNERS).

## Key material and secrets

PoD receipts are public proofs; private keys are never part of a contribution.

The following must **never** be committed, attached to an issue, or pasted into
a pull request:

- `.pod/keys/` (receipt identity key, Rekor anchor key) and any `*.pem` / `*.key`;
- `.pod/approvers/*.pem` and `.pod/witnesses/*.pem` (per-person private keys);
- `.pod/events.jsonl` and `.pod/tmp/` (raw evidence and previews may contain
  secrets);
- access tokens, CI secrets, cloud credentials, or real customer paths and
  identifiers.

Commit only the public proofs described in [docs/CI.md](docs/CI.md): manifests,
approval chains, approver/witness public-key registries, Rekor anchors and
pinned log keys. The repository `.gitignore` already excludes the dangerous
paths; do not bypass it with `git add -f`.

If you accidentally commit key material, treat the key as compromised: rotate
it immediately and follow the key-compromise guidance in
[SECURITY.md](SECURITY.md), and tell the maintainers privately.

## DSH plugin changes

`plugin/` is a Host-only DSH bundle. Its job is to capture raw session evidence
that the CLI later seals into a receipt — no model requests, no tool
registration, no prompt changes. Keep it that way.

When changing the plugin:

- Keep it dependency-free; import Node.js built-in modules only.
- Keep capture **hash-first**: store `sha256` plus a bounded preview
  (`maxPreviewBytes`, 2 KiB by default), never a full tool payload.
- Only write inside the session workspace (`<workspace>/.pod/`), serialize
  appends per file, and contain every listener/I/O failure — capture must never
  break a session.
- Keep the existing `session/event` subscription and record kinds
  (`tool_call`, `tool_result`, `usage`, `turn_end`). If the JSONL record format
  changes, bump its `v` field and keep the CLI's evidence parser compatible.
- Update `plugin/docs/DETAIL.md` and `plugin/docs/DETAIL.zh.md` when behavior
  changes, and `plugin/locale/en.json` + `plugin/locale/zh.json` **together**
  when user-facing plugin metadata changes.
- Keep `plugin/package.json` `engines.dsh` in sync with the DSH versions you
  tested; bump the plugin version independently from the CLI version.
- The plugin contract test in `test/pod.test.mjs` must pass. It exercises the
  event mapping, preview bounds and hashes without needing a full DSH install.
  For manual verification, install the local directory through
  DSH → **Plugins** → **Add plugin** and confirm records appear in
  `.pod/events.jsonl`.

## Documentation and translations

English is the source language for new documentation, and translations are
derived from it. See [docs/i18n.md](docs/i18n.md) for the language policy,
translation workflow and fallback rules. When you change user-facing text:

- update the English source first;
- update affected translations in the same pull request when practical, or
  open a follow-up issue if you cannot;
- do not translate commands, flags, file paths, JSON field names, hashes or
  identifiers.

## Issues and feature requests

Use the GitHub issue forms:

- [Bug report](.github/ISSUE_TEMPLATE/bug.yml) — reproducible defects. Include
  the PoD-lite version or commit, OS, Node.js version, exact commands, expected
  versus actual behavior, and relevant output with secrets redacted.
- [Feature request](.github/ISSUE_TEMPLATE/feature.yml) — start with the problem
  you are trying to solve, then the proposed shape.

## Security reports

Do not use the public issue tracker for vulnerabilities. Report them privately
through GitHub Security Advisories as described in [SECURITY.md](SECURITY.md).
Include a minimal reproduction and redact secrets; never attach live private
keys or production manifests.

## Review and release process

- CI (`.github/workflows/pod.yml`) runs the test suite and verifies any committed
  receipts. Missing or failing checks block merge.
- A maintainer reviews every pull request; security-sensitive areas also need an
  owner from [`.github/CODEOWNERS`](.github/CODEOWNERS).
- Maintainers merge pull requests; contributors do not merge their own changes
  unless they are maintainers acting within the project's review rules.
- Releases are cut by maintainers: version bump, `CHANGELOG.md` update, tag, and
  (for release receipts) the anchoring/witness gates described in
  [docs/CI.md](docs/CI.md). Tag pushes run
  [`.github/workflows/release.yml`](.github/workflows/release.yml), which must
  validate the tag/version pair, owner placeholders (`npm run release:check`)
  and the committed receipts before publishing. The owner-specific bootstrap and
  repository settings are in [docs/RELEASE.md](docs/RELEASE.md).
  `package.json` is currently marked `private`, so
  publishing to npm is a maintainer-only decision that also requires a public
  release checklist.

## Questions

If GitHub Discussions is enabled for the repository, start a thread there.
Otherwise open an issue using the feature-request form and state that it is a
question. For anything security-related, follow [SECURITY.md](SECURITY.md)
instead.
