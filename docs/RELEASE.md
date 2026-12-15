# Release checklist (M1)

This document is the go-live checklist for the GitHub-first v0.1.x release. It
covers the owner-specific values that cannot be filled in the repository, the
GitHub settings, and the PoD release-receipt flow.

`release.yml` intentionally refuses to publish a release while the repository
still has owner placeholders or missing package metadata. Run the check locally
before tagging.

## 1. Fill owner-specific values

```bash
# preview first
npm run release:prepare -- --owner <github-org-or-user> --contact <security-or-conduct-url> --dry-run

# apply
npm run release:prepare -- --owner <github-org-or-user> --contact <security-or-conduct-url>

# must pass
npm run release:check
```

`release:prepare` updates:

| File | Placeholder | Replaced with |
| --- | --- | --- |
| `README.md`, `README.zh-CN.md` | `<owner>` | `https://github.com/<owner>/pod-lite` clone URL |
| `examples/github-actions/*` | `<owner>` | real repository URL |
| `.github/CODEOWNERS` | `@your-org/maintainers` | `@<owner>` (or pass `--codeowner @team`) |
| `CODE_OF_CONDUCT.md` | `<conduct-reporting-contact>` | `--contact` value |
| `package.json` | missing repository metadata | `repository`, `homepage`, `bugs` |

Then commit the result and re-run the tests (`npm test`). Any change after the
last seal requires a new release receipt before publishing.

## 2. GitHub repository settings

Create the repository as `pod-lite` (public), then enable:

- **About**: description, website, topics
  `ai-agents`, `provenance`, `sigstore`, `rekor`, `attestation`,
  `supply-chain`, `transparency-log`, `delivery`.
- **Social preview**: a screenshot of the review page.
- **Security**: private vulnerability reporting, secret scanning + push
  protection, Dependabot alerts/security updates.
- **Actions**: default workflow permissions `read`; allow only the pinned
  actions used in `.github/workflows/`.
- **Environments**: create `release` with required reviewers; the anchor job in
  `pod.yml` targets it.
- **Branches**: protect `main` — require the test matrix, require review, forbid
  force pushes and deletions.
- **CODEOWNERS**: confirm the team referenced in `.github/CODEOWNERS` exists.

Commands that work with the GitHub CLI (adjust owner/repo):

```bash
gh repo edit <owner>/pod-lite \
  --description "Tamper-evident delivery receipts for agent work" \
  --add-topic ai-agents --add-topic provenance --add-topic sigstore \
  --add-topic rekor --add-topic attestation --add-topic supply-chain \
  --add-topic transparency-log --add-topic delivery

# Private vulnerability reporting
gh api -X PUT repos/<owner>/pod-lite/private-vulnerability-reporting

# Secret scanning + push protection (public repos; requires permission)
gh api -X PATCH repos/<owner>/pod-lite \
  -f security_and_analysis[secret_scanning][status]=enabled \
  -f security_and_analysis[secret_scanning_push_protection][status]=enabled
```

Branch protection and environment reviewers are simplest in the UI:
**Settings → Branches / Environments**.

## 3. Push and first CI

```bash
git push origin main
git push origin v0.1.0 v0.1.1 v0.1.2 v0.1.3   # tags for the release history
```

Watch the first CI run: the test matrix (Node 20/22/24) and CodeQL must pass.
If an Action SHA is stale or a runner behavior differs, fix forward; do not
disable the gate.

## 4. Produce the release receipt

Build the release receipt on the exact tagged commit, then anchor/witness/approve
it. Prefer committing the proof files under `.pod/` so the release workflow can
attach and verify them.

```bash
# on the release commit, after npm test
pod-lite seal --artifact src --artifact schema --artifact docs --artifact README.md \
  --note "vX.Y.Z release candidate"
pod-lite anchor latest --pin             # explicit URL; staging for rehearsal
pod-lite anchor latest --environment production --pin   # v0.2.1+ release anchors
pod-lite witness sign latest --by w1
pod-lite witness sign latest --by w2
pod-lite approve latest --by alice --action "review passed" --scope release
pod-lite approve latest --by bob   --action "approve release" --scope release
pod-lite verify latest --online --require-anchor --require-approvals \
  --require-pinned-log --require-witness --witness-threshold 2
pod-lite render latest
```

For v0.2+ releases, verify the signed trust root and commit the metadata:

```bash
pod-lite trust update --trust-dir trust \
  --fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
pod-lite verify latest --online --require-anchor --require-approvals \
  --require-pinned-log --require-witness --require-trust-root \
  --require-production-log \
  --trust-dir trust \
  --trust-fingerprint "$(tr -d '[:space:]' < trust/root.fingerprint)"
```

The release workflow performs this automatically when `trust/root.json` and
`trust/root.fingerprint` are committed, and requires the anchor to use the
production Rekor pin.

Commit the public proof files:
`.pod/latest.json`, `.pod/manifests/`, `.pod/anchors/`, `.pod/approvals/`,
`.pod/approvers/registry.json`, `.pod/trust/`, `.pod/witnesses/registry.json`.
For v0.2+ also commit the signed `trust/` metadata and
`trust/root.fingerprint`.
Never commit keys or `.pod/events.jsonl`.

## 5. Tag and publish

```bash
# package.json version must equal the tag without the leading v
git tag -a vX.Y.Z -m "PoD-lite vX.Y.Z"
git push origin vX.Y.Z
```

`release.yml` then:

1. validates tag/version;
2. runs `npm run release:check`, lint and the test suite;
3. verifies the committed example receipt and, if present, the release receipt
   (`--online --require-anchor --require-approvals --require-pinned-log`, plus
   `--require-witness` when a witness sidecar exists);
4. creates the GitHub Release with generated notes;
5. attaches the committed proof files.

If the check fails, fix the placeholders/metadata and re-tag (or move the tag —
only before the release is published).

## 6. npm publishing (deferred)

The package is currently `private: true`; GitHub source distribution is the v0.1
decision. If/when npm publishing is approved:

1. remove `private`, keep `files` accurate, publish a dry run;
2. reserve the `pod-lite` name after a final name/namespace review;
3. publish from a protected release job, not a maintainer laptop;
4. add an `npm publish --provenance` attestation and link the release receipt.

## 7. Post-release

- Add the release receipt as a GitHub Release asset (the workflow does this when
  proof files are committed).
- Update `CHANGELOG.md` (the `[Unreleased]` section becomes the next version).
- Re-run `npm run release:check` after any owner/contact change.
- Rotate and re-pin keys only through the documented runbooks; old receipts stay
  valid, new receipts use the new registry/pins.
