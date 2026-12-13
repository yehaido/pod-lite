# PoD-lite architecture

Status: **current** for v0.1.x. Last reviewed: 2026-12-13.
Companion documents: [MANIFEST.md](MANIFEST.md), [THREAT-MODEL.md](THREAT-MODEL.md),
[CI.md](CI.md).

PoD-lite is a zero-dependency Node.js toolkit that turns an agent delivery into a
signed, content-addressed receipt. This document explains the moving parts, how
data flows through them, where persistent state lives, and why the design looks
the way it does.

## 1. Goals

- **Proof, not logs.** A receipt is a complete, verifiable object, not a pointer
  into a log service.
- **Offline verification.** Anything needed to verify a receipt is either inside
  the receipt or in a small sidecar; the CLI does not need the producing platform.
- **Small and auditable.** No runtime dependencies; Node.js built-ins only.
- **Optional external commitments.** Rekor anchoring, approvals and witnesses are
  layers that can be enabled per project without changing the receipt format.
- **Works where agents work.** Windows, macOS, Linux, DSH sessions, file-sandboxed
  environments, and CI runners.

## 2. Component map

```mermaid
flowchart LR
  subgraph Agent session
    A[Agent / DSH session] --> P[DSH plugin<br/>plugin/index.js]
    P --> E[(.pod/events.jsonl)]
  end

  subgraph CLI["pod-lite CLI (src/cli.mjs)"]
    CMD[command layer]
    R[renderer<br/>src/render.mjs]
    CMD --> R
  end

  subgraph Core["src/core"]
    M[manifest.mjs<br/>seal / verify]
    W[workspace.mjs<br/>git + artifact scan]
    EV[events.mjs<br/>JSONL evidence]
    K[keys.mjs<br/>Ed25519 / fingerprints]
    CN[canonical.mjs + hash.mjs]
    RK[rekor.mjs<br/>anchoring + SET/checkpoint]
    TR[trust.mjs<br/>pinned log keys]
    AP[approvals.mjs<br/>multi-sig chain]
    WI[witness.mjs<br/>checkpoint cosignatures]
    TRT[trustroot.mjs<br/>signed trust metadata]
  end

  E --> EV --> M
  W --> M
  K --> M
  CN --> M
  CMD --> M
  CMD --> RK
  CMD --> TR
  CMD --> AP
  CMD --> WI
  CMD --> TRT
  M --> MF[(.pod/manifests/*.json<br/>.pod/latest.json)]
  RK --> AN[(.pod/anchors/*.json)]
  TR --> TP[(.pod/trust/rekor.json)]
  AP --> AC[(.pod/approvals/*.json)]
  WI --> WC[(.pod/anchors/*.witness.json)]
  TRT --> TF[(trust/root.json<br/>targets/snapshot/timestamp)]
  TRT --> TC[(.pod/trust/cache/)]
  MF --> R
  AN --> R
  AC --> R
  WC --> R
```

The same flows work without the DSH plugin: `pod-lite record`, `check` and `note`
append command/check/approval events through the same `.pod/events.jsonl`
contract.

## 3. Repository layout

| Path | Responsibility |
| --- | --- |
| `src/cli.mjs` | Argument parsing, command dispatch, human/JSON output, exit codes |
| `src/render.mjs` | Self-contained HTML review page, English/Chinese string tables |
| `src/index.mjs` | Programmatic exports (core API) |
| `src/core/canonical.mjs` | Deterministic JSON serialization (sorted keys, undefined dropped) |
| `src/core/hash.mjs` | SHA-256 over bytes/JSON/files, bounded UTF-8 truncation |
| `src/core/keys.mjs` | Ed25519 generation/import/export, signing, verification, fingerprints |
| `src/core/events.mjs` | Append-only JSONL evidence log and summaries |
| `src/core/workspace.mjs` | Optional git inspection, diff/status parsing, artifact walker/globs |
| `src/core/manifest.mjs` | Config/init, seal, manifest loading, verification, replay |
| `src/core/rekor.mjs` | `hashedrekord` proposal, log-key fetch, SET/checkpoint/inclusion proof verification |
| `src/core/trust.mjs` | Pinned Rekor log identities (TOFU store) |
| `src/core/approvals.mjs` | Approval key registry, hash-linked approval chain, policy checks |
| `src/core/witness.mjs` | Witness registry, checkpoint co-signatures, threshold checks |
| `src/core/trustroot.mjs` | Signed trust metadata, bootstrap/update, anti-rollback, log pin + registry verification |
| `schema/manifest.schema.json` | Machine-readable manifest v0.1 schema |
| `plugin/` | Host-only DSH bundle that captures `session/event` evidence |
| `examples/demo/` | Committed signed receipt + review page, verifiable offline |
| `scripts/` | Syntax/JSON checks, DSH live-capture validator |
| `test/pod.test.mjs` | Unit, integration, plugin-contract and CLI end-to-end tests |
| `.github/workflows/` | Test matrix, receipt verification, release, CodeQL |
| `docs/` | Manifest spec, threat model, CI, i18n, this document |

## 4. Persistent state and key hierarchy

All local state lives under `.pod/` in the workspace (never in the source tree of
the CLI itself):

```
.pod/
  config.json                 task/agent defaults, key fingerprint, approval policy
  keys/ed25519.pem            receipt identity key (secret)
  keys/rekor-anchor.pem       Rekor anchor key, ECDSA P-256 (secret, created by anchor)
  manifests/<short>.json      signed receipts (public)
  latest.json                 copy of the most recent receipt (public)
  events.jsonl                raw evidence JSONL, previews may be sensitive (private)
  anchors/<short>.json        Rekor anchor records (public)
  anchors/<short>.witness.json witness co-signatures (public)
  approvers/registry.json     approver public keys + roles (public, governance)
  approvers/<name>.pem        approver keys (secret)
  approvals/<short>.json      hash-linked approval chains (public)
  witnesses/registry.json     witness public keys + roles (public, governance)
  witnesses/<name>.pem        witness keys (secret)
  trust/rekor.json            pinned Rekor log keys (public, governance)
  trust/cache/                verified trust metadata cache (gitignored)
  tmp/                        ephemeral stdio capture for record/replay
```

Repository-level trust metadata (v0.2+) lives at `trust/root.json`,
`trust/targets.json`, `trust/snapshot.json` and `trust/timestamp.json`. The
local cache under `.pod/trust/cache/` only holds metadata that passed signature,
expiry and anti-rollback checks.

Key hierarchy:

| Key | Algorithm | Purpose | Rotation |
| --- | --- | --- | --- |
| Receipt identity | Ed25519 | Signs the whole manifest | `init --force`, then re-seal; old receipts remain valid but cannot be re-signed |
| Rekor anchor | ECDSA P-256 | Signs manifest file bytes for `hashedrekord` | delete/re-anchor; log key is separate and unchanged |
| Approver | Ed25519 | Signs approval payloads | `keygen --force`; old approvals stop verifying against the new registry key |
| Witness | Ed25519 | Signs Rekor checkpoints | `witness keygen --force`; re-sign the checkpoint |
| Rekor log | ECDSA P-256 (external) | Signs SET and checkpoints | log operator; pin the new key after out-of-band verification |
| Trust root / targets / snapshot / timestamp | Ed25519 | Sign policy, log pins and freshness metadata | `trust` rotation; root cross-signs updates |

The receipt key and the anchor key are deliberately separate: a compromised CI
anchor key can only publish manifest bytes it already has, not forge identity.

## 5. Lifecycle

### 5.1 Capture

Two producers write the same JSONL contract:

1. **DSH plugin** subscribes to the post-commit `session/event` feed and maps
   `tool/call`, `tool/result`, `assistant/message` usage and `turn/end` into
   bounded records (`v: 1`, `ts`, `sessionId`, `seq`, `workspace`). Appends are
   queued per file so concurrent sessions cannot interleave partial lines.
2. **CLI** `record`/`check` execute a command with file-backed stdio (no child
   pipes, which are denied in some sandboxes), hash stdout/stderr, and append a
   `command` record. `check` adds a `check` record; `note` adds approvals/notes.

### 5.2 Seal

```mermaid
sequenceDiagram
  participant CLI
  participant WS as workspace
  participant EV as events
  participant K as keys
  participant FS as .pod/

  CLI->>WS: inspect workspace (git optional)
  CLI->>WS: collect artifacts (files/dirs/globs)
  CLI->>EV: read JSONL evidence
  CLI->>CLI: build unsigned payload (task, agent, workspace, diff, commands, tools, artifacts, checks, approvals, cost, environment)
  CLI->>CLI: id = "pod:" + sha256(canonical(unsigned))
  CLI->>K: sign canonical({id, ...unsigned})
  CLI->>FS: write .pod/manifests/<short>.json + .pod/latest.json
```

- Git is optional: without a repository the diff is derived from artifact hashes
  with status `added`.
- The receipt stores only hashes and bounded previews for command output and tool
  payloads; prompt text is reduced to a hash if recorded at all.
- Sealing is a snapshot. Later evidence does not mutate an existing receipt; a new
  seal produces a new id.

### 5.3 Verify

```mermaid
sequenceDiagram
  participant V as verifier
  participant M as manifest
  participant FS as workspace
  participant S as sidecars

  V->>M: load manifest JSON
  V->>M: check format + recompute id + verify Ed25519
  V->>FS: hash each artifact and each diff file
  opt --replay
    V->>V: re-run replayable commands, compare exit/stdout
  end
  opt --require-approvals
    V->>S: load approval chain, verify links/signatures/policy
  end
  opt --require-anchor
    V->>S: load anchor, verify entry/key/SET/checkpoint/inclusion proof, optional online
  end
  opt --require-pinned-log
    V->>S: compare anchor log id with .pod/trust/rekor.json
  end
  opt --require-witness
    V->>S: verify witness co-signatures over the checkpoint and threshold
  end
  opt --require-trust-root
    V->>S: verify root -> targets -> snapshot -> timestamp and anti-rollback
    V->>S: select the Rekor pin by logID and verify registry hashes
  end
```

Verification is read-only unless `--replay` is passed. Every check is reported by
name; the process exits non-zero if any requested check fails. Optional sidecars
are reported as skipped when absent and the corresponding `--require-*` flag was
not set.

### 5.4 Anchor, approve, witness, render

- **Anchor:** build a `hashedrekord` proposal for the exact manifest file bytes,
  fetch the Rekor log public key, POST to the configured log, then store the
  entry body, SET, checkpoint, inclusion proof and log key in the anchor sidecar.
  `--pin` records the log identity in `.pod/trust/rekor.json`.
- **Approve:** append a signed approval whose payload binds the manifest id,
  manifest file sha256, chain position, previous signature hash and the policy
  hash. The policy lives in `.pod/config.json` and is snapshotted into the chain.
- **Witness:** sign the Rekor checkpoint with an independent key and store it in
  the witness sidecar. Verification checks anchor binding, registry identity and
  a distinct-witness threshold.
- **Render:** merge the receipt with the verified sidecars into one
  self-contained HTML page. All interpolated values are escaped; the page has no
  scripts and makes no network requests. Language is selected with `--lang`.

## 6. Design decisions

| Decision | Rationale | Trade-off |
| --- | --- | --- |
| Zero runtime dependencies | Small supply-chain surface, easy audit, tests run offline | Some utilities (globs, YAML, canonicalization) are implemented locally |
| Canonical JSON (sorted keys) | Stable `id`/signature across platforms and key order | Not full RFC 8785 for every number/Unicode edge case; v0.1 documents the subset |
| Sidecars instead of embedding anchors/approvals/witnesses | The receipt is sealed once; sidecars can accrue without rewriting the signed bytes | More files to commit and verify; verifier must resolve sidecars by manifest id |
| Separate receipt/anchor keys | Compromise containment; anchor key is used by CI | Two keys to manage and rotate |
| File-backed stdio in `record`/`replay` | Child pipes are denied in DSH's file sandbox and some CI sandboxes | Output is echoed after the command finishes, not streamed live |
| Bounded previews, hashes for the rest | Preserves privacy while keeping evidence re-hashable | Preview text can still be sensitive |
| Git optional | Works in non-git workspaces and artifact-only deliveries | Non-git receipts fall back to artifact-derived diffs |
| Plugin is capture-only | Cannot prompt, register tools or steer the model; easy to reason about | Requires DSH; CLI record/check covers other harnesses |
| Review page is static HTML | Verifiable offline, no server to deploy, no XSS via scripts | Some visual polish requires hand-written CSS; no interactive filtering |
| `pod:` id prefix is format, `pod-lite` is binary | Keeps old receipts compatible after the CLI rename | Prefix and binary name intentionally differ |

## 7. Failure and concurrency behavior

- **Append-only evidence:** the plugin serializes writes per file; the CLI appends
  one JSON line per command/check/note. A corrupt line is ignored by the evidence
  reader rather than invalidating the whole log.
- **Sealing reads the log once:** concurrent captures after the seal are not part
  of that receipt. This is deliberate (snapshot semantics).
- **No silent fallbacks:** missing keys, missing anchors, mismatched registries or
  unreadable artifacts fail with a named error or check. Optional gates are the
  only "not requested" path.
- **Crash safety:** manifests and sidecars are written as complete JSON documents;
  verification recomputes from content, so a partially written file fails loudly
  instead of being trusted. There is no fsync/journal guarantee; use normal git or
  CI durability for the public proof files.
- **On-line verification:** network failures produce a failed `anchor:online`
  check, not a false success. Offline verification never touches the network.

## 8. Testing and CI architecture

- `test/pod.test.mjs` builds temporary projects and covers canonical JSON,
  signing, seal/verify, tampering, replay, rendering/i18n, the DSH plugin
  contract, RFC 6962 proof math, Rekor SET/checkpoint (mock log), approvals,
  trust pinning, witnesses, and CLI end-to-end behavior.
- Tests are offline and self-contained; live Rekor calls are manual/CI-gated only.
- `.github/workflows/pod.yml` runs the test matrix (Node 20/22/24), verifies the
  committed demo receipt, and provides opt-in full verification and release
  anchoring with secret guards.
- `.github/workflows/release.yml` validates the tag against `package.json`, runs
  the test/license/syntax checks, verifies committed receipts, and creates the
  GitHub Release (optionally attaching committed proof files).
- `codeql.yml` analyses the JavaScript/TypeScript sources.

## 9. Extension points

- **New evidence sources:** write the same JSONL contract (`v: 1`) into
  `.pod/events.jsonl`; `seal` consumes `command`, `check`, `approval`, `note`,
  `tool_call`, `tool_result`, `usage`, `turn_end`.
- **New gate types:** implement a sidecar + verifier, wire a `--require-*` flag,
  and expose it in `applySidecarChecks`/renderer. Manifest format changes require
  a new `podVersion` (see [MANIFEST.md](MANIFEST.md)).
- **New UI languages:** add a string table to `src/render.mjs` and extend
  `--lang`; keep English as the source language (see [i18n.md](i18n.md)).
- **Other harnesses:** the plugin is DSH-specific; other harnesses can emit the
  same JSONL or shell out to `pod-lite record`/`check`.
- **Other logs:** the anchor sidecar isolates Rekor-specific fields; a new log
  type would get its own sidecar and verifier instead of changing manifest v0.1.

## 10. Known constraints

- Manifest v0.1 is frozen; additive changes need `podVersion 0.2`.
- No TUF root, no log-key rotation window, no networked witness service; see the
  [threat model](THREAT-MODEL.md) residual-risk register.
- `--replay` executes commands; it is not a sandbox.
- Artifact paths are resolved relative to a workspace root; verification of
  untrusted receipts should use a disposable workspace.
- The review page is static and dark-themed today; light mode/accessibility work
  is tracked as polish.
