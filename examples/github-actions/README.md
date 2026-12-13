# Example: verify PoD receipts in GitHub Actions

This directory shows a consumer repository that commits PoD proof files under
`.pod/` and verifies them in CI. It is an example, not an active workflow (files
under `examples/` are inert).

## What to commit

Commit the public proof files produced by `pod-lite`:

```
.pod/latest.json            # or .pod/manifests/*.json
.pod/approvals/*.json
.pod/approvers/registry.json
.pod/anchors/*.json
.pod/anchors/*.witness.json
.pod/trust/rekor.json
.pod/witnesses/registry.json
```

Never commit `.pod/keys/`, `.pod/approvers/*.pem`, `.pod/witnesses/*.pem` or
`.pod/events.jsonl`.

## PR gate

[`verify.yml`](verify.yml) installs the CLI from source and verifies every
committed manifest. It needs no secrets.

For a merge gate, add `--require-approvals` (and `--require-anchor
--require-pinned-log --require-witness` once the project is anchoring releases).
Verification is offline; add `--online` only if the runner may call Rekor.

## Release anchoring

Anchoring mutates public state, so keep it in a separate workflow gated by a tag
or manual dispatch. The anchor key belongs in a repository secret
(`POD_ANCHOR_KEY`) and an independent witness key in `POD_WITNESS_KEY`; see
[docs/CI.md](../../docs/CI.md) for the full pattern.

```yaml
- name: Anchor the release receipt
  env:
    POD_ANCHOR_KEY: ${{ secrets.POD_ANCHOR_KEY }}
  run: |
    mkdir -p .pod/keys
    printf '%s\n' "$POD_ANCHOR_KEY" > .pod/keys/rekor-anchor.pem
    chmod 600 .pod/keys/rekor-anchor.pem
    node .pod-lite-tool/src/cli.mjs anchor latest --pin
    node .pod-lite-tool/src/cli.mjs verify latest --online --require-anchor --require-pinned-log
```

The demo repository itself follows the same rules; see the badges and workflow
files in the project root for a working implementation.

## Try it locally

```bash
# from this example directory
git clone --depth 1 https://github.com/<owner>/pod-lite.git .pod-lite-tool
node .pod-lite-tool/src/cli.mjs verify manifest.json --dir ../demo
```
