# PoD-lite API

Status: **public API v0.1.x**. Last reviewed: 2026-12-13.
Companion documents: [MANIFEST.md](MANIFEST.md), [ARCHITECTURE.md](ARCHITECTURE.md),
[THREAT-MODEL.md](THREAT-MODEL.md).

The package has two module entry points:

| Entry | Stability | Purpose |
| --- | --- | --- |
| `pod-lite` (`src/index.mjs`) | Public, stable within 0.1.x | Read-only verification and rendering |
| `pod-lite/experimental` (`src/experimental.mjs`) | **Unstable** | Producers: init, seal, keys, anchoring, approvals, witnesses, raw events |

The CLI is the primary interface. The public API is for independent verifiers,
review tools, dashboards and tests. It never creates keys or writes `.pod/`
state; every function is read-only except `verifyManifest(..., { replay: true })`
which executes recorded commands.

> While the package is `private: true` (GitHub-first distribution), import the
> files directly (`./src/index.mjs` after cloning) or `npm link` the package and
> import `pod-lite`. The npm publish decision is tracked in
> [CONTRIBUTING.md](../CONTRIBUTING.md).

## Quick example

```js
import {
  loadManifest,
  verifyManifest,
  loadAnchor,
  verifyAnchor,
  loadApprovalChain,
  verifyApprovalChain,
  loadWitnessRecord,
  verifyWitnesses,
  loadTrust,
  verifyPinnedLog,
  renderReviewHtml,
} from 'pod-lite';

const manifestPath = '.pod/latest.json';
const manifest = await loadManifest(manifestPath);

// Core receipt: signature, content address, artifact hashes.
const verification = await verifyManifest(manifest, { root: process.cwd() });

// Optional proof layers.
const anchor = await loadAnchor(process.cwd(), manifest.id);
const anchorCheck = anchor ? await verifyAnchor({ manifest, manifestPath, anchor, online: true }) : null;

const chain = await loadApprovalChain(process.cwd(), manifest.id);
const approvalCheck = chain ? await verifyApprovalChain({ root: process.cwd(), manifestPath, manifest, chain }) : null;

const witnessRecord = await loadWitnessRecord(process.cwd(), manifest.id);
const witnessCheck = anchor && witnessRecord
  ? await verifyWitnesses({ root: process.cwd(), manifest, anchor, record: witnessRecord, threshold: 1 })
  : null;

const trust = await loadTrust(process.cwd());
const pinCheck = anchor ? await verifyPinnedLog({ anchor, trust }) : null;

const html = renderReviewHtml(manifest, verification, {
  approval: approvalCheck,
  approvalChain: chain,
  anchor: anchorCheck,
  witness: witnessCheck,
  witnessRecord,
  pin: pinCheck,
  lang: 'en', // or 'zh'
});
```

`verifyManifest` is the only required call for receipt integrity; the sidecar
calls are independent gates. A receipt whose core verifies is **not** thereby
anchored, approved or witnessed.

## Public exports

### Manifest

| Export | Signature | Notes |
| --- | --- | --- |
| `POD_VERSION` | `string` | `"0.1"` — manifest format version |
| `PodError` | `class` | Errors have `code` (e.g. `ENOENT`, `EKEY`, `EREKOR`) |
| `loadManifest(path)` | `Promise<Manifest>` | Parses JSON; throws `PodError('EJSON')` on malformed input |
| `verifyManifest(manifest, options?)` | `Promise<Verification>` | `{ root, replay?, strict?, timeoutMs? }` |
| `renderReviewHtml(manifest, verification?, options?)` | `string` | `{ lang?: 'en'\|'zh', approval..., anchor..., witness..., pin..., generatedAt? }` |

`Verification` shape:

```ts
{
  ok: boolean,
  checks: Array<{ name: string; ok: boolean; detail: string }>,
  artifacts: Array<{ path: string; ok: boolean }>,
  diff: Array<{ path: string; ok: boolean }>,
  replayed: Array<{ argv: string[]; ok: boolean; detail: string; stdoutSha256: string }>,
  fingerprint: string | null,
  approval?: ..., anchor?: ..., pin?: ..., witness?: ...
}
```

### Canonical JSON and hashing

| Export | Signature | Notes |
| --- | --- | --- |
| `canonicalize(value)` | `string` | Deterministic JSON used for `id` and signatures |
| `canonicalBytes(value)` | `Buffer` | UTF-8 bytes of `canonicalize` |
| `sha256Hex(data)` | `string` | Accepts string/Buffer/Uint8Array |
| `sha256Text(text)` | `string` | UTF-8 string |
| `sha256Canonical(value)` | `string` | Canonical JSON hash |

Canonicalization sorts object keys recursively, drops `undefined` members and
preserves array order. v0.1 documents this subset; it is not a full RFC 8785
implementation for every numeric/Unicode edge case.

### Keys

| Export | Signature | Notes |
| --- | --- | --- |
| `fingerprintOf(publicKeyBase64)` | `string` | `ed25519:<16 hex>` used in receipts/UI |
| `importPublicKey(publicKeyBase64)` | `KeyObject` | Base64 SPKI DER |
| `verifyPayload(publicKeyBase64, payload, signatureBase64)` | `boolean` | Ed25519 verify over canonical payload |

These allow verifying an Ed25519 signature over a payload you reconstructed
yourself, e.g. in another language's verifier test harness.

### Rekor anchoring

| Export | Signature | Notes |
| --- | --- | --- |
| `loadAnchor(root, manifestId)` | `Promise<Anchor \| null>` | Reads `.pod/anchors/<short>.json` |
| `anchorPath(root, manifestId)` | `string` | Sidecar path helper |
| `verifyAnchor({ manifest, manifestPath, anchor, online?, fetchImpl? })` | `Promise<AnchorResult>` | Entry digest/key, log key binding, SET, checkpoint, RFC 6962 inclusion proof; `online` re-queries the log |
| `verifyCheckpoint(checkpoint, logPublicKeyPem, rootHashHex, treeSize)` | `{ ok, detail, ... }` | Signed-note checkpoint verification |
| `hashLeaf(bytes)` / `computeRoot(index, size, leafHashHex, proofHex)` | `string` | RFC 6962 helpers for custom verifiers |

`AnchorResult` includes `{ ok, checks, anchor: { uuid, url, logIndex, treeSize, fingerprint, entryUrl }, online }`.
`verifyAnchor` is offline by default; pass `online: true` to confirm the log
still serves the same entry. Network failures become failed checks, never a
false success.

### Approvals

| Export | Signature | Notes |
| --- | --- | --- |
| `loadApprovalChain(root, manifestId)` | `Promise<Chain \| null>` | `.pod/approvals/<short>.json` |
| `approvalChainPath(root, manifestId)` | `string` | Sidecar path helper |
| `verifyApprovalChain({ root, manifestPath, manifest, chain })` | `Promise<ApprovalResult>` | Signature + registry identity + prev-hash links + policy hash + threshold/roles |

`ApprovalResult` includes `{ ok, checks, summary: { policy, approvals, distinctApprovers, approvers, roles, missingRoles, satisfied } }`.
The registry (`.pod/approvers/registry.json`) is the trust input for roles; see
[THREAT-MODEL.md](THREAT-MODEL.md) on why registry governance is out of band.

### Witnesses

| Export | Signature | Notes |
| --- | --- | --- |
| `loadWitnessRecord(root, manifestId)` | `Promise<WitnessRecord \| null>` | `.pod/anchors/<short>.witness.json` |
| `witnessPath(root, manifestId)` | `string` | Sidecar path helper |
| `parseCheckpoint(checkpoint)` | `{ origin, treeSize, rootHash }` | Signed-note body parser |
| `verifyWitnesses({ root, manifest, anchor, record, threshold? })` | `Promise<WitnessResult>` | Registry identity, anchor/checkpoint binding, signatures, distinct threshold |

### Trust pins

| Export | Signature | Notes |
| --- | --- | --- |
| `loadTrust(root)` | `Promise<Trust>` | `.pod/trust/rekor.json` |
| `trustPath(root)` | `string` | Store path helper |
| `verifyPinnedLog({ anchor, trust })` | `{ ok, checks, pin }` | Log URL/logID/key match against the pinned identity |

### Signed trust metadata (v0.2+)

| Export | Signature | Notes |
| --- | --- | --- |
| `loadTrustDirectory(dir)` | `Promise<TrustFiles>` | Reads root/targets/snapshot/timestamp bytes |
| `verifyRoot(rootMeta, opts?)` | `{ ok, checks, signed }` | Self-signatures, threshold roles, expiry |
| `verifyRootUpdate(newRoot, trustedRoot, opts?)` | `{ ok, checks }` | Cross-signed root rotation: old + new root thresholds |
| `verifyTrustBundle(files, opts?)` | `BundleResult` | Root + targets + snapshot + timestamp + hash bindings |
| `bootstrapRoot({ root, rootFile, expectedFingerprint })` | `Promise<Result>` | First import requires an out-of-band fingerprint |
| `updateTrust({ root, trustDir, cacheDir, expectedFingerprint, offline })` | `Promise<TrustResult>` | Verify, anti-rollback and cache; bootstraps when needed |
| `resolveLogPin(bundle, { logId, url, environment, allowRetired })` | `{ ok, checks, pin }` | Select the signed Rekor pin by logID |
| `verifyRegistryFiles({ root, bundle })` | `{ ok, checks }` | Check approver/witness registry hashes |
| `summarizeTrust(bundle)` | `object \| null` | Versions, expiries and log pins |
| `fingerprintFile(file)` | `Promise<string>` | `sha256:<hex>` of raw root bytes |
| `legacyTrustFromBundle(bundle)` | `Trust` | Bridge to the v0.1 pin verifier |
| `verifyTrustBundle` result | `{ ok, checks, root, targets, snapshot, timestamp }` | `targets` contains validated `rekorLogs`/`registries`/`policies` |

Typical verifier flow:

```js
import { updateTrust, resolveLogPin, verifyRegistryFiles } from 'pod-lite';

const trust = await updateTrust({
  root: process.cwd(),
  trustDir: 'trust',
  expectedFingerprint: 'sha256:9653d64891f21c7abfed49a04c3fac21f8f53d658a8ea92193bcac51bd49bc11',
});
if (!trust.ok) throw new Error('trust metadata failed');

const pin = resolveLogPin(trust, {
  logId: anchor.rekor.logID,
  url: anchor.rekorUrl,
  environment: 'staging',
});
const registries = await verifyRegistryFiles({ root: process.cwd(), bundle: trust });
```

The CLI equivalent is documented in [TRUST-ROOT.md](TRUST-ROOT.md).

## Stability policy

- **Public surface:** the exports documented above. Within `0.1.x`, names and
  documented signatures stay compatible. Additive exports are allowed.
- **Behavioral changes:** a verification that used to pass must not start failing
  for an unchanged receipt without a security reason and a release note.
- **Experimental surface:** everything under `pod-lite/experimental` (and any
  undocumented `src/core/*` import) may change in any release. It exists for
  producers and tests, not for long-lived integrations.
- **Manifest format:** `podVersion` is independent of the package version; see
  [MANIFEST.md §7](MANIFEST.md#7-versioning-and-compatibility).
- **Schema:** published at `pod-lite/schema/manifest.schema.json` and
  `schema/manifest.schema.json`.

## Errors

All public functions either return a result object with an `ok` boolean (for
verification) or throw `PodError` with a stable `code`. Common codes:

| Code | Meaning |
| --- | --- |
| `ENOENT` | A required file/sidecar does not exist |
| `EJSON` | Malformed manifest/JSON |
| `EKEY` | Key mismatch or unreadable key material |
| `EREKOR` | Rekor response/network/proof problem |
| `EAPPROVAL` / `EWITNESS` | Sidecar binding or policy problem |
| `EUSAGE` | Invalid API/CLI arguments |

Verification failures are reported as `ok: false` with named checks, not thrown;
this makes it safe to render partial reports and aggregate gates.

## Live tests

The normal test suite is offline. Two opt-in tests exercise real integrations:

```bash
# Writes one permanent entry to the selected log (staging by default).
POD_LIVE_REKOR=1 npm run test:live

# Validates a real DSH capture log without committing it.
POD_LIVE_EVENTS_FILE=/path/to/.pod/events.jsonl npm run test:live
```

See [CI.md](CI.md) for the coverage command and release gating.
