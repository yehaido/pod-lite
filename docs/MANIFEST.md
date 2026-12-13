# PoD manifest v0.1

This document specifies the **PoD delivery manifest**, the signed record that
PoD-lite produces when an agent delivery is sealed. It is the reference for
anyone implementing a producer or an independent verifier.

- Status: **current, stable within v0.1**. See [versioning](#7-versioning-and-compatibility).
- Machine-readable schema: [`schema/manifest.schema.json`](../schema/manifest.schema.json)
  (`$id: urn:pod-lite:schema:manifest:0.1`, JSON Schema draft 2020-12).
- Reference implementation: [`src/core/manifest.mjs`](../src/core/manifest.mjs),
  [`src/core/canonical.mjs`](../src/core/canonical.mjs),
  [`src/core/keys.mjs`](../src/core/keys.mjs).
- Verifiable example: [`examples/demo/manifest.json`](../examples/demo/manifest.json).

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** and **MAY** are
to be interpreted as described in RFC 2119. Statements about behavior specific
to the reference implementation are marked as such.

## 1. Scope and terminology

- **Manifest** (also called a **receipt**): one JSON object describing a
  delivery — task, agent, workspace, diff, commands, artifacts, checks,
  approvals, cost, environment — plus its content-addressed `id` and a
  signature.
- **Unsigned payload**: the manifest with `id` and `signer` removed. Its
  canonical form is hashed to produce the `id` and signed by the producer.
- **Canonical payload**: the manifest with only `signer` removed; that is, the
  unsigned payload plus `id`. Its canonical form is the signed message.
- **Producer**: the tool that assembles and signs a manifest (the `pod-lite seal`
  command).
- **Verifier**: any party that checks a manifest. The reference verifier is
  `pod-lite verify`.
- **Workspace root**: the directory the receipt describes. Artifact and diff
  paths are resolved against it.

A manifest is a JSON object, encoded as UTF-8 without a byte-order mark. On disk
the reference producer writes it as pretty-printed JSON (two-space indent) with
a trailing newline, but **file formatting is not part of the format** — `id` and
signature are defined over the canonical form (§5), not over the bytes on disk.
(Rekor anchoring does bind the exact file bytes; see [docs/CI.md](CI.md).)

## 2. Top-level fields

A v0.1 manifest is an object with **14 required fields** and three optional
ones. Unknown top-level or nested members are not allowed by the schema.

| Field | Required | Type | Summary |
| --- | --- | --- | --- |
| `podVersion` | yes | string | Format version. Const `"0.1"`. |
| `id` | yes | string | Content address: `pod:` + 64 lowercase hex chars. |
| `createdAt` | yes | string | Seal time, ISO 8601 date-time. |
| `task` | yes | object | Task identity. |
| `agent` | yes | object | Producing agent and model. |
| `workspace` | yes | object | Git/workspace snapshot at seal time. |
| `diff` | yes | object | Change set and file content hashes. |
| `commands` | yes | array | Recorded command evidence. |
| `artifacts` | yes | array | Delivered files with SHA-256. |
| `checks` | yes | array | Pass/fail checks. |
| `approvals` | yes | array | Human approvals recorded in the manifest. |
| `cost` | yes | object | Token and wall-clock accounting. |
| `environment` | yes | object | OS/architecture/Node.js environment. |
| `signer` | yes | object | Ed25519 public key, signature and signing time. |
| `tools` | no | array | Harness tool-call evidence paired by `callId`. |
| `note` | no | string | Free-form note, at most 4000 characters. |
| `links` | no | object | Map of string keys to string values. |

The reference producer always emits `tools` (possibly as an empty array); the
schema permits it to be omitted by other producers. An empty `artifacts`,
`commands`, `checks` or `approvals` array is schema-valid, and the reference
verifier accepts it: **the format does not enforce a minimum evidence policy.**
Consumers that require evidence SHOULD enforce their own policy (for example
"at least one passing check" or "at least one artifact").

## 3. Nested field reference

### 3.1 `task`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `id` | yes | string, min 1 | Stable task identifier. |
| `title` | yes | string, 1–300 chars | Human-readable task title. |
| `source` | yes | string, 1–100 chars | Where the task came from (`manual`, `cli`, an issue URL, ...). |
| `promptSha256` | no | string \| null | SHA-256 of the prompt **text**; the prompt itself is never stored. |

### 3.2 `agent`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `name` | yes | string, 1–200 chars | Agent name. |
| `version` | yes | string, ≤100 chars | Agent software version (not the PoD version). |
| `harness` | yes | string, ≤100 chars | Harness or runtime that drove the agent. |
| `model` | no | string, ≤200 chars | Model identifier. |
| `sessionId` | no | string, ≤200 chars | Harness session identifier. |

### 3.3 `workspace`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `root` | yes | string | Workspace path recorded portably; the reference implementation writes `"."`. |
| `gitRepo` | yes | boolean | Whether the workspace was a Git repository at seal time. |
| `baseCommit` | yes | string \| null | `git rev-parse HEAD` at seal time. |
| `branch` | yes | string \| null | Branch name, or null for a detached HEAD / non-git workspace. |
| `dirty` | yes | boolean | Whether the working tree differed from `baseCommit` (reference: at least one changed file). |

In a non-git workspace, `gitRepo` is `false`, `baseCommit` and `branch` are
`null`, and the diff (§3.4) is synthesized from the artifact list.

### 3.4 `diff`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `patchSha256` | yes | 64 hex chars | Digest committing to the patch text and the file-level change list. |
| `files` | yes | array | One entry per changed file. |

Each `files[]` entry:

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `path` | yes | string, min 1 | POSIX-style path relative to the workspace root. |
| `status` | yes | enum | `added`, `modified`, `deleted` or `renamed`. |
| `additions` | yes | integer ≥ 0 | Added lines (advisory; `0` for untracked files in the reference producer). |
| `deletions` | yes | integer ≥ 0 | Deleted lines (advisory). |
| `sha256` | yes | string \| null | SHA-256 of the file's current content; `null` for deleted files. |

`patchSha256` is a commitment, not a self-contained proof: the patch text is not
stored in the manifest, so a verifier cannot recompute it from the manifest
alone. The reference producer derives it as the SHA-256 of the UTF-8 string
`<git diff HEAD>\n<path>:<status>:<sha256|->` lines joined by `\n`. The `sha256`
values in `files[]` are the authoritative content binding and **are**
recomputed by `pod-lite verify`.

For a non-git workspace the reference producer sets `files` to the artifact list
(`status: "added"`, zero line counts) and derives `patchSha256` from the
`path:sha256` lines.

### 3.5 `commands[]`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `id` | yes | string, min 1 | Command record identifier. |
| `argv` | yes | array of strings, min 1 | Exact argument vector; `argv[0]` is the executable. |
| `cwd` | yes | string | Working directory, workspace-relative (`"."` for the root). |
| `startedAt` | yes | string | ISO 8601 start time. |
| `durationMs` | yes | integer ≥ 0 | Wall-clock duration. |
| `exitCode` | yes | integer \| null | Process exit code; `null` if unavailable. |
| `stdoutSha256` | yes | 64 hex chars | SHA-256 of the raw stdout bytes. |
| `stdoutBytes` | yes | integer ≥ 0 | Number of stdout bytes. |
| `stderrSha256` | yes | 64 hex chars | SHA-256 of the raw stderr bytes. |
| `stderrBytes` | yes | integer ≥ 0 | Number of stderr bytes. |
| `replayable` | no | boolean | Whether a verifier may re-run this command. |
| `stdoutPreview` | no | string | Bounded preview (reference default: 2048 UTF-8 bytes). |
| `stderrPreview` | no | string | Bounded preview. |

Hashes cover the full output; previews are conveniences and MUST NOT be used in
place of the hashes. A verifier MUST NOT execute a command unless `replayable`
is `true` and replay was explicitly requested.

### 3.6 `tools[]` (optional)

Captured by a harness plugin (the DSH plugin in this repository). Calls and
results are paired by `callId`; an unpaired call is kept with `null` result
fields so the receipt can still show that a tool ran.

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `callId` | yes | string | Harness tool-call identifier. |
| `tool` | yes | string, 1–200 chars | Tool name. |
| `startedAt` | yes | string | ISO 8601 time (call time, or first observed event for a result-only record). |
| `argsSha256` | no | string \| null | SHA-256 of the raw tool-argument payload. |
| `finishedAt` | no | string \| null | ISO 8601 completion time. |
| `outputSha256` | no | string \| null | SHA-256 of the canonical tool result content. |
| `isError` | no | boolean \| null | Whether the tool reported an error. |

Only hashes are stored for tool payloads; a harness plugin may additionally
write bounded previews to its raw evidence log, which is **not** part of the
manifest.

### 3.7 `artifacts[]`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `path` | yes | string, min 1 | POSIX-style path relative to the workspace root. |
| `sha256` | yes | 64 hex chars | SHA-256 of the file content. |
| `bytes` | yes | integer ≥ 0 | File size. |
| `kind` | yes | enum | `file`, `report`, `evidence`, `review` or `other`. |

Artifacts are the files the delivery explicitly claims. The reference producer
refuses to attach `.pod/keys` key material as an artifact. Paths SHOULD be
relative and stay inside the workspace root; verifiers SHOULD treat absolute or
escaping paths as untrusted input.

### 3.8 `checks[]`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `name` | yes | string, 1–200 chars | Check name. |
| `status` | yes | enum | `pass`, `fail` or `skip`. |
| `detail` | no | string, ≤2000 chars | Human-readable detail. |
| `evidenceSha256` | no | string \| null | Hash of the evidence behind the check (reference: the command's stdout hash). |

The status is **recorded**, not re-evaluated by the verifier. A verifier that
wants independent evidence should replay the associated command (if
`replayable`) or run its own checks.

### 3.9 `approvals[]`

These are the approvals captured in the manifest at seal time.

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `id` | yes | string, min 1 | Approval record identifier. |
| `action` | yes | string, 1–300 chars | What was approved. |
| `approvedBy` | yes | string, 1–200 chars | Who approved it (a name, not a verified identity). |
| `at` | yes | string | ISO 8601 time. |
| `scope` | yes | string, 1–300 chars | Scope of the approval. |
| `note` | no | string, ≤2000 chars | Optional note. |

`approvals[]` is a record of events, not a cryptographic policy. Signed
approval chains with thresholds and required roles are stored **outside** the
manifest in `.pod/approvals/<manifest-id>.json` and are verified by
`pod-lite verify --require-approvals`; see [docs/CI.md](CI.md) and the README.

### 3.10 `cost`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `tokensIn` | yes | integer \| null, ≥ 0 | Input tokens attributed to the task. |
| `tokensOut` | yes | integer \| null, ≥ 0 | Output tokens attributed to the task. |
| `usd` | yes | number \| null, ≥ 0 | Estimated cost in US dollars. |
| `wallClockMs` | yes | integer ≥ 0 | Total wall-clock time attributed to the task. |

Cost values are producer-reported accounting, not attested measurements.

### 3.11 `environment`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `os` | yes | string | OS platform (reference: `process.platform`, e.g. `linux`, `win32`, `darwin`). |
| `arch` | yes | string | CPU architecture (reference: `process.arch`). |
| `node` | yes | string | Node.js version (reference: `process.version`). |
| `cwd` | yes | string | Working directory recorded portably (`"."`). |

The environment is self-reported by the producer; the signature shows it was not
changed after sealing, not that it is true.

### 3.12 `signer`

| Field | Required | Type | Description |
| --- | --- | --- | --- |
| `alg` | yes | string | Signature algorithm. Const `"ed25519"`. |
| `publicKey` | yes | string, ≥16 chars | Base64 (standard, padded) DER SPKI of the Ed25519 public key. |
| `signature` | yes | string, ≥16 chars | Base64 (standard, padded) Ed25519 signature over the canonical payload (§5.3). |
| `signedAt` | yes | string | ISO 8601 signing time. |

The public key travels with the receipt, so no prior key exchange is needed. The
reference fingerprint is `ed25519:` followed by the first 16 lowercase hex
characters of `SHA-256(SPKI DER)`; a fingerprint identifies a key but is not a
security boundary (use the full public key or an out-of-band pin).

`signer` is necessarily excluded from the signed payload (a signature cannot
sign itself). `signer.signedAt` is therefore **not** covered by the signature;
use `createdAt` (covered by both `id` and signature) or the Rekor entry's
`integratedTime` for trusted time.

## 4. Optional members

- `note`: free-form producer note (≤4000 characters), included in the canonical
  payload and therefore signed.
- `links`: object mapping string keys to string values (for example related
  issue URLs), signed.

## 5. Canonical JSON, content addressing and signatures

### 5.1 Canonical JSON

`canonicalize(value)` produces the canonical JSON text. The rules are:

1. Encode as UTF-8. There is no byte-order mark.
2. For objects: drop members whose value is `undefined` or a function; sort all
   remaining member names with the default JavaScript string order (UTF-16 code
   unit order — **not** locale order, **not** UTF-8 byte order); canonicalize
   each value recursively.
3. For arrays: preserve order and canonicalize each element recursively.
4. `Date` values are converted to their `toISOString()` form.
5. `null`, booleans and strings are preserved; strings use JSON escaping.
6. Numbers use ECMAScript `JSON.stringify` semantics. Non-finite numbers become
   `null`; producers MUST only emit finite numbers and the integers required by
   the schema.
7. Serialize with `JSON.stringify` and no whitespace (no spaces, no newlines).

This is a PoD-specific canonicalization, **not** RFC 8785 (JCS). In particular,
object keys are sorted by JavaScript string order and number formatting follows
ECMAScript. Implementations MUST reproduce these rules exactly. Inputs with
duplicate JSON keys are ambiguous; consumers SHOULD reject them, and producers
MUST NOT emit them.

### 5.2 Content address (`id`)

Let `unsigned` be the manifest with `id` and `signer` removed. Then:

```text
id = "pod:" + lowercase_hex(SHA-256(UTF-8(canonicalize(unsigned))))
```

The `id` therefore covers every manifest field except `id` itself and
`signer`.

### 5.3 Signature

Let `signedPayload` be the manifest with `signer` removed — equivalently
`{ "id": ..., ...unsigned }`. The signature is:

```text
signature = Ed25519-Sign(privateKey, UTF-8(canonicalize(signedPayload)))
```

Ed25519 is used in its pure, no-prehash form (RFC 8032). The signature is
base64-encoded; `signer.publicKey` is the base64 DER SPKI public key;
`signer.alg` is `"ed25519"`.

In pseudocode, sealing and verification are:

```js
// Sealing
const unsigned = manifestWithout(manifest, ['id', 'signer']);
const id = `pod:${sha256Hex(utf8(canonicalize(unsigned)))}`;
const signedPayload = { id, ...unsigned };
const signature = ed25519Sign(privateKey, utf8(canonicalize(signedPayload)));

// Verification (order matters)
const { id: claimedId, signer, ...unsigned } = manifest;
const expectedId = `pod:${sha256Hex(utf8(canonicalize(unsigned)))}`;
const idOk = claimedId === expectedId;
const payload = { id: claimedId, ...unsigned };
const signatureOk = ed25519Verify(signer.publicKey, utf8(canonicalize(payload)), signer.signature);
```

Consequences of this construction:

- changing any unsigned field invalidates both the `id` and the signature;
- reformatting the manifest file (whitespace, member order) changes neither;
- changing `signer.publicKey` breaks verification (the signature no longer
  matches the key), so key substitution is detected;
- changing `signer.signedAt` alone does **not** break verification (it is
  metadata outside the signature).

## 6. Verification

A verifier MUST perform these steps in order and MUST reject the manifest if any
required step fails. For a structurally valid receipt that fails a check, the
reference CLI reports the named failures and exits `1`; unreadable or malformed
input exits `1` with an error message.

1. **Parse.** The input MUST be a JSON object. Reject malformed JSON, duplicate
   members and trailing garbage.
2. **Format.** All 14 required fields MUST be present and `podVersion` MUST be a
   supported version (`"0.1"` for this version of the format). The reference
   check is named `format`.
3. **Content address.** Recompute `id` from the unsigned payload (§5.2) and
   compare it exactly. Reference check: `id`.
4. **Signature.** Verify the Ed25519 signature over the canonical payload
   (§5.3) with `signer.publicKey`; require `signer.alg === "ed25519"`. Reference
   check: `signature`.
5. **Artifact hashes.** For every entry in `artifacts`, resolve `path` against
   the workspace root, hash the file content with SHA-256, and compare. A
   missing file fails. Reference checks: `artifact:<path>` and the aggregate
   `artifacts`.
6. **Diff hashes.** For every `diff.files` entry with a non-null `sha256` and a
   status other than `deleted`, hash the current file and compare. Reference
   check: `diff`.
7. **Replay (optional).** When replay is requested (`pod-lite verify --replay`), for
   every command with `replayable: true`, run `argv` with `cwd` under the
   workspace root, compare the exit code, and — with `--strict` — compare the
   stdout SHA-256 as well. Replays MUST NOT run unless explicitly requested.
   Reference checks: `replay:<command>`.
8. **Schema validation (optional).** A verifier MAY validate against
   [`schema/manifest.schema.json`](../schema/manifest.schema.json) before the
   other steps. The reference `pod-lite verify` does **not** run a full JSON Schema
   validator; its `format` check covers required fields and the version only.
9. **Optional sidecars.** Signed artifacts stored beside the manifest are
   verified when present and when the corresponding gates are requested:
   approval chains (`.pod/approvals/`), Rekor anchors (`.pod/anchors/`), pinned
   log keys (`.pod/trust/rekor.json`), and witness co-signatures
   (`*.witness.json`). These files are **not** part of the manifest; see
   [docs/CI.md](CI.md) and the README for the gate flags
   (`--require-approvals`, `--require-anchor`, `--require-pinned-log`,
   `--require-witness`, `--witness-threshold`).

Workspace root resolution in the reference CLI: `--dir` when given; otherwise
the project root inferred from a `.pod/manifests/<file>.json` path; otherwise
the current working directory.

**Untrusted receipts.** Verification reads files named by the manifest and
`--replay` executes recorded commands. Treat receipts from untrusted sources as
untrusted input and replay only inside an isolated environment.

**What a valid receipt proves.** That the manifest was not modified after
sealing, that the listed artifacts had the listed bytes when verified, and that
the commands/checks/approvals are recorded as stated. It does **not** prove code
quality, safety, business correctness, the truth of the agent's identity, or
that unlisted files were untouched. See the README's "what it proves / does not
prove" section.

## 7. Versioning and compatibility

### 7.1 `podVersion` versus package version

Several version numbers coexist and MUST NOT be conflated:

| Version | Where | Meaning |
| --- | --- | --- |
| `podVersion` | manifest field | **Format** version of the manifest. Currently `"0.1"`. |
| package version | `package.json` (`pod-lite`) | Release version of the CLI/library (SemVer). Currently `0.1.0`. |
| plugin version | `plugin/package.json` | DSH bundle release version, independent of the CLI. Currently `0.1.0`. |
| sidecar record versions | `.pod/anchors/`, `.pod/approvals/`, `.pod/trust/` | Their own `v` fields (currently `1`); independent of `podVersion`. |
| raw evidence record version | `.pod/events.jsonl` records | Plugin JSONL `v` field (currently `1`); independent of `podVersion`. |

A patch release of the CLI can happen without any format change, and a format
change can ship in any release. The CHANGELOG records both.

### 7.2 Change rules for `podVersion`

`podVersion` is `MAJOR.MINOR`.

- **MINOR** changes add only backward-compatible capabilities, such as new
  optional fields that a reader may ignore safely, or clarifications that do not
  change verification results.
- **MAJOR** changes break compatibility: removing, renaming or retyping a field;
  changing a field's meaning; changing canonicalization; changing the signed
  payload construction or signature algorithm; or changing verification results
  for existing receipts.
- While the major version is `0`, the format is in initial development and a
  breaking change MAY be signalled by a new minor version (for example `0.1` to
  `0.2`), following SemVer's pre-1.0 convention. Each such change MUST be called
  out in the CHANGELOG with a migration note.

Changes that require a new `podVersion` MUST NOT be made silently inside `0.1`.

### 7.3 Reader and writer obligations

- A verifier **MUST** reject a manifest whose `podVersion` it does not
  recognize. It MUST NOT guess, upgrade in place, or treat an unknown version as
  the latest.
- A verifier that supports several versions MUST apply the rules of the version
  declared in the manifest; it MUST NOT apply newer rules to older receipts.
- A producer **MUST** emit the version whose rules it actually followed.
- v0.1 objects are **closed**: the schema sets `additionalProperties: false` at
  every object level. Producers MUST NOT add ad-hoc fields to a v0.1 manifest.
  The reference verifier ignores unknown members that passed canonicalization,
  but such receipts are non-conforming and schema-based validators reject them.
- Consumers SHOULD tolerate unknown top-level members only when they explicitly
  choose best-effort behavior; the safe default is to reject.

### 7.4 Backward compatibility promise

Within the `0.x` line the project commits to:

1. **Existing v0.1 receipts remain verifiable** by future releases. A security
   fix that must reject a previously accepted receipt will be treated as a
   breaking change, documented, and called out in a security advisory.
2. **v0.1 field semantics are frozen.** We will not remove, rename, retype or
   change the meaning of an existing v0.1 field.
3. **New required fields only appear in a new `podVersion`.** Additive optional
   fields can appear in a new minor version with a new schema `$id`.
4. **Old verifiers fail closed on new formats**: they reject an unknown
   `podVersion` instead of silently mis-verifying it.
5. **Migration notes** accompany every new `podVersion`: what changed, who must
   upgrade, and how old and new receipts are verified side by side.

### 7.5 What is not covered by the version

`podVersion` does not version:

- the sidecar formats (approval chains, Rekor anchors, trust pins, witness
  records) — each has its own `v`;
- the raw plugin evidence format (`.pod/events.jsonl`) — its records have their
  own `v`;
- the CLI command-line interface;
- the trust model. The trust model and its current limitations (TOFU log
  pinning, no Sigstore TUF root, local witnesses) are described in the README
  and [SECURITY.md](../SECURITY.md); improvements there do not change
  `podVersion`.

## 8. Reference files

| Path | Content |
| --- | --- |
| [`schema/manifest.schema.json`](../schema/manifest.schema.json) | Machine-readable v0.1 schema. |
| [`src/core/canonical.mjs`](../src/core/canonical.mjs) | Canonicalization implementation. |
| [`src/core/hash.mjs`](../src/core/hash.mjs) | SHA-256 helpers. |
| [`src/core/keys.mjs`](../src/core/keys.mjs) | Ed25519 key generation, signing, verification, fingerprints. |
| [`src/core/manifest.mjs`](../src/core/manifest.mjs) | Seal and verify implementation. |
| [`src/core/approvals.mjs`](../src/core/approvals.mjs) | Multi-signature approval chains (sidecar). |
| [`src/core/rekor.mjs`](../src/core/rekor.mjs) | Rekor anchoring and anchor verification (sidecar). |
| [`src/core/trust.mjs`](../src/core/trust.mjs) | Pinned Rekor log keys (sidecar). |
| [`src/core/witness.mjs`](../src/core/witness.mjs) | Witness co-signatures (sidecar). |
| [`examples/demo/manifest.json`](../examples/demo/manifest.json) | A complete, signed, verifiable v0.1 receipt. |

For the trust model, anchoring and CI gates, read the README and
[docs/CI.md](CI.md). For language and translation rules affecting this document,
see [docs/i18n.md](i18n.md).
