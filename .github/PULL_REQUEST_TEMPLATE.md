## Summary

<!-- What does this change do, and why? Link the issue or design discussion. -->

Refs #

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation or translation
- [ ] Manifest format or JSON Schema change
- [ ] DSH plugin change
- [ ] CI, tooling or release workflow
- [ ] Security hardening (describe below; report unreported vulnerabilities privately per `SECURITY.md`)

## Testing

Commands run locally:

- [ ] `node test/pod.test.mjs` — all tests pass
- [ ] `npm run lint` — syntax and JSON checks pass
- [ ] `node src/cli.mjs demo` — end-to-end demo seals and verifies
- [ ] `(cd examples/demo && node ../../src/cli.mjs verify manifest.json)` — committed receipt still verifies
- [ ] DSH plugin: installed the local bundle in DSH and confirmed `.pod/events.jsonl` capture (only if the plugin changed)

Additional test notes, environment details, or cases not covered by the suite:

<!-- ... -->

## Manifest / schema impact

- [ ] No manifest format, canonicalization, signature or sidecar change
- [ ] Changes the manifest format or JSON Schema (podVersion impact described below)
- [ ] Changes canonicalization, signing, approval, anchor or witness verification

If any box above is checked, include:

- what changed and why it cannot be done compatibly in v0.1;
- the `podVersion` impact (stay on `0.1` vs. new version) and the compatibility
  statement required by `docs/MANIFEST.md`;
- proof that existing v0.1 receipts still verify, or a migration note.

<!-- ... -->

## Secret material confirmation

- [ ] No private keys, `*.pem` / `*.key` files, `.pod/keys/`, `.pod/approvers/*.pem`, `.pod/witnesses/*.pem` or `.pod/events.jsonl` are included in this pull request.
- [ ] No CI secrets, tokens, credentials or customer data are included in code, tests, fixtures or commit history.
- [ ] I did not use `git add -f` to include a file excluded by `.gitignore`.
- [ ] No secrets are pasted in this description or in commit messages.

## Documentation and compatibility

- [ ] Documentation updated (README, `docs/`, plugin docs) where behavior changed
- [ ] Translations updated or a follow-up translation issue noted (see `docs/i18n.md`)
- [ ] `CHANGELOG.md` updated under `[Unreleased]`
- [ ] DCO sign-off present on every commit (`git commit -s`, per `CONTRIBUTING.md`)

## Checklist

- [ ] Change is focused and the diff is limited to what the description says
- [ ] New behavior is covered by tests (regression test included for bug fixes)
- [ ] No existing signed receipt, key or committed example was modified
- [ ] I have read `CONTRIBUTING.md` and `CODE_OF_CONDUCT.md`
