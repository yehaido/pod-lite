# PoD in CI

PoD receipts are designed to be verified by CI, not just by humans opening
`review-*.html`. This page shows the production shape we recommend.

## What to gate

| Gate | Command | When |
| --- | --- | --- |
| Manifest + artifact integrity | `pod verify latest` | every PR / push |
| Replayable command evidence | `pod verify latest --replay` | trusted runners |
| Multi-signature approvals | `pod verify latest --require-approvals` | before merge |
| Rekor anchoring | `pod verify latest --require-anchor` | release / deploy |
| Full transparency proof | `pod verify latest --online --require-anchor --require-pinned-log` | release / audit |

`pod verify` exits non-zero when any required check fails, so it can be the last
step of a pipeline or a required status check.

## What to commit, what to keep secret

Commit these (they are public proofs, not secrets):

```
.pod/manifests/*.json      # signed receipts
.pod/approvals/*.json      # multi-sig chains
.pod/approvers/registry.json  # public keys + roles
.pod/anchors/*.json        # Rekor entries (public log data)
.pod/trust/rekor.json      # pinned log IDs / public keys
```

Never commit:

```
.pod/keys/                 # receipt identity key + Rekor anchor key
.pod/approvers/*.pem       # approver private keys (each reviewer keeps their own)
.pod/events.jsonl          # raw evidence may contain previews of sensitive text
.pod/tmp/
```

The checked-in proof files are enough to verify `pod verify`; the private keys
only create new records.

## Bootstrap the trust pin once

```bash
pod trust pin --url https://rekor.sigstage.dev   # or rekor.sigstore.dev
git add .pod/trust/rekor.json && git commit -m "Pin Rekor log"
```

After that, `pod verify --require-pinned-log` fails if a receipt points at a
different log key, which is what stops a forged/rogue Rekor endpoint from
silently replacing the ledger.

## Workflow: PR gate

```yaml
name: receipts
on: [pull_request]

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - name: Verify PoD receipts
        shell: bash
        run: |
          set -euo pipefail
          shopt -s globstar nullglob
          for manifest in .pod/manifests/*.json; do
            node pod/src/cli.mjs verify "$manifest" --require-approvals
          done
```

> Adjust `pod/src/cli.mjs` to wherever this repository is checked out in your
> pipeline (a submodule, a `pod/` checkout step, or `npm i -g` from your fork).

## Workflow: release anchoring

Anchoring needs the Rekor anchor private key. Store it as a repository secret
(`POD_ANCHOR_KEY`, PEM contents), never in the repository.

```yaml
name: anchor
on:
  workflow_dispatch:
    inputs:
      receipt: { description: 'latest or manifest path', default: 'latest' }
  release:
    types: [published]

jobs:
  anchor:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - name: Restore anchor key
        env:
          POD_ANCHOR_KEY: ${{ secrets.POD_ANCHOR_KEY }}
        run: |
          mkdir -p .pod/keys
          printf '%s\n' "$POD_ANCHOR_KEY" > .pod/keys/rekor-anchor.pem
          chmod 600 .pod/keys/rekor-anchor.pem
      - name: Anchor receipt
        run: node pod/src/cli.mjs anchor "${{ inputs.receipt || 'latest' }}" --pin
      - name: Verify full chain
        run: node pod/src/cli.mjs verify "${{ inputs.receipt || 'latest' }}" --online --require-anchor --require-pinned-log
      - uses: actions/upload-artifact@v4
        with:
          name: pod-anchors
          path: .pod/anchors/
```

Commit the uploaded anchor file (or let a bot commit it) so the proof is stored
next to the receipt. Anchoring is append-only and idempotent enough to retry.

## Production hardening checklist

- [ ] `pod trust pin` committed; CI verifies with `--require-pinned-log`.
- [ ] Receipt identity key and Rekor anchor key live outside the repository.
- [ ] Approver private keys never leave reviewers' machines; only
      `registry.json` and approval chains are committed.
- [ ] PR gate requires approvals; release gate requires anchor + online check.
- [ ] Rekor URL pinned in workflow variables (or hardcoded to production).
- [ ] Follow-up: Sigstore TUF root and witness cosignature for full split-view
      resistance (current version pins the log key with TOFU and verifies
      SET + checkpoint).

## Why two keys?

The receipt is signed by the ed25519 *identity key* (who delivered what). The
Rekor entry is signed by the ECDSA P-256 *anchor key* (what was published, when).
Keeping them separate means a compromised CI anchor key cannot forge past
receipts — it can only publish the exact manifest bytes it already has.
