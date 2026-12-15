# PoD in CI

PoD receipts are designed to be verified by CI, not just by humans opening
`review-*.html`. This page shows the production shape we recommend.

## What to gate

| Gate | Command | When |
| --- | --- | --- |
| Manifest + artifact integrity | `pod-lite verify latest` | every PR / push |
| Replayable command evidence | `pod-lite verify latest --replay` | trusted runners |
| Multi-signature approvals | `pod-lite verify latest --require-approvals` | before merge |
| Rekor anchoring | `pod-lite verify latest --require-anchor` | release / deploy |
| Independent witness | `pod-lite verify latest --require-witness --witness-threshold 1` | release / audit |
| Full transparency proof | `pod-lite verify latest --online --require-anchor --require-pinned-log` | release / audit |
| Tagged release | `.github/workflows/release.yml` | `v*` tag push |

`pod-lite verify` exits non-zero when any required check fails, so it can be the last
step of a pipeline or a required status check.

## What to commit, what to keep secret

Commit these (they are public proofs, not secrets):

```
.pod/manifests/*.json      # signed receipts
.pod/approvals/*.json      # multi-sig chains
.pod/approvers/registry.json  # public keys + roles
.pod/anchors/*.json        # Rekor entries (public log data)
.pod/witnesses/registry.json  # witness public keys
.pod/trust/rekor.json      # pinned log IDs / public keys
```

Never commit:

```
.pod/keys/                 # receipt identity key + Rekor anchor key
.pod/approvers/*.pem       # approver private keys (each reviewer keeps their own)
.pod/witnesses/*.pem       # witness keys (kept by the independent witness operator)
.pod/events.jsonl          # raw evidence may contain previews of sensitive text
.pod/tmp/
```

The checked-in proof files are enough to verify `pod-lite verify`; the private keys
only create new records.

## Bootstrap the trust pin once

```bash
pod-lite trust pin --url https://rekor.sigstage.dev   # or rekor.sigstore.dev
git add .pod/trust/rekor.json && git commit -m "Pin Rekor log"
```

After that, `pod-lite verify --require-pinned-log` fails if a receipt points at a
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
      - name: Witness checkpoint (optional)
        env:
          POD_WITNESS_KEY: ${{ secrets.POD_WITNESS_KEY }}
        run: |
          set -euo pipefail
          if [ -z "${POD_WITNESS_KEY:-}" ]; then
            echo "POD_WITNESS_KEY not configured; skipping witness signature."
            exit 0
          fi
          mkdir -p .pod/witnesses
          printf '%s\n' "$POD_WITNESS_KEY" > .pod/witnesses/witness.pem
          chmod 600 .pod/witnesses/witness.pem
          node pod/src/cli.mjs witness keygen --name witness --force
          node pod/src/cli.mjs witness sign latest --by witness
      - name: Verify full chain
        run: |
          set -euo pipefail
          args=(--online --require-anchor --require-pinned-log)
          if compgen -G ".pod/anchors/*.witness.json" > /dev/null; then
            args+=(--require-witness)
          fi
          node pod/src/cli.mjs verify "${{ inputs.receipt || 'latest' }}" "${args[@]}"
      - uses: actions/upload-artifact@v4
        with:
          name: pod-anchors
          path: |
            .pod/anchors/
            .pod/witnesses/registry.json
```

Commit the uploaded anchor file (or let a bot commit it) so the proof is stored
next to the receipt. Anchoring is append-only and idempotent enough to retry.

## Workflow: tagged release

[`.github/workflows/release.yml`](../.github/workflows/release.yml) runs on every
`v*` tag and is the final gate before publishing:

1. validates that the tag equals `v` + `package.json` version (a mismatch fails);
2. runs `npm run release:check` (fails on unresolved owner/contact placeholders
   or missing package repository metadata), `npm run lint` and the full test
   suite;
3. verifies the committed example receipt;
4. if `.pod/latest.json` is committed, verifies it as a release receipt with
   `--online --require-anchor --require-approvals --require-pinned-log` (and
   `--require-witness` when a witness sidecar is present); if `trust/root.json`
   and `trust/root.fingerprint` are committed, it also passes
   `--require-trust-root --require-production-log --trust-dir trust
   --trust-fingerprint <published>`;
5. extracts the matching `CHANGELOG.md` section for the tag (falling back to
   generated notes), creates the GitHub Release, and attaches the committed
   proof files (manifest, anchors, approvals, trust pin, witness registry) to
   the release.

The workflow uses only the built-in `GITHUB_TOKEN`; it does not need repository
secrets. If no release receipt is committed, the release is published without
one and the job prints a notice instead of silently downgrading a gate.

The `Verify committed receipts` CI job also runs `pod-lite trust update` against
the committed `trust/` directory when present. Trust metadata verification is
offline; timestamp expiry is an intentional release gate (rebuild or rotate the
metadata before it expires).

## Coverage and live tests

- `npm run test:coverage` uses Node's built-in experimental test coverage and
  runs on the Node 22 leg of the matrix. It is informational today; treat large
  drops as a review signal.
- `npm run test:live` runs the opt-in integration tests in `test/live/`. They
  are skipped unless `POD_LIVE_REKOR=1` (writes a real transparency-log entry)
  or `POD_LIVE_EVENTS_FILE` (validates a real DSH capture log) is set. Do not
  put live tests in the default PR workflow.

## Workflow: trust timestamp refresh

[`.github/workflows/trust-timestamp.yml`](../.github/workflows/trust-timestamp.yml)
runs monthly and on manual dispatch. It uses the `POD_TRUST_TIMESTAMP_KEY`
secret (timestamp role only), re-signs `trust/timestamp.json` when less than 45
days remain (or when `force=true`), verifies the result with `trust update`, and
opens a pull request. It never pushes to `main`; merge the PR through the normal
checks. See [TRUST-ROOT.md](TRUST-ROOT.md#automated-timestamp-refresh).

## Production hardening checklist

- [ ] `pod-lite trust pin` committed; CI verifies with `--require-pinned-log`.
- [ ] Receipt identity key and Rekor anchor key live outside the repository.
- [ ] Approver private keys never leave reviewers' machines; only
      `registry.json` and approval chains are committed.
- [ ] PR gate requires approvals; release gate requires anchor + online check.
- [ ] Witness key held by an independent operator; release gate requires
      `--require-witness` when witnessed.
- [ ] Rekor URL pinned in workflow variables (or hardcoded to production).
- [ ] Follow-up: Sigstore TUF root and a networked witness service for full
      split-view resistance (current version pins the log key with TOFU,
      verifies SET + checkpoint, and supports local witness co-signatures).

## Why two keys?

The receipt is signed by the ed25519 *identity key* (who delivered what). The
Rekor entry is signed by the ECDSA P-256 *anchor key* (what was published, when).
Keeping them separate means a compromised CI anchor key cannot forge past
receipts — it can only publish the exact manifest bytes it already has.
