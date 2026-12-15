/**
 * PoD-lite public API — read-only verification and rendering.
 *
 * This surface is the stable contract for independent verifiers and embedders:
 * load a manifest, verify it, resolve optional proof sidecars, and render the
 * review page. Producer-side helpers (sealing, key generation, anchoring,
 * approval/witness creation) live in `pod-lite/experimental` and are explicitly
 * unstable.
 *
 * Stability: public exports listed in docs/API.md are kept compatible within
 * the 0.1.x line; removing or changing a signature is a breaking change.
 */
export {
  POD_VERSION,
  PodError,
  loadManifest,
  verifyManifest,
} from './core/manifest.mjs';
export { canonicalBytes, canonicalize } from './core/canonical.mjs';
export { sha256Canonical, sha256Hex, sha256Text } from './core/hash.mjs';
export { fingerprintOf, importPublicKey, verifyPayload } from './core/keys.mjs';
export { renderReviewHtml } from './render.mjs';
export {
  anchorPath,
  computeRoot,
  hashLeaf,
  loadAnchor,
  verifyAnchor,
  verifyCheckpoint,
} from './core/rekor.mjs';
export {
  approvalChainPath,
  loadApprovalChain,
  verifyApprovalChain,
} from './core/approvals.mjs';
export { loadTrust, trustPath, verifyPinnedLog } from './core/trust.mjs';
export {
  loadWitnessRecord,
  parseCheckpoint,
  verifyWitnesses,
  witnessPath,
} from './core/witness.mjs';
export {
  bootstrapRoot,
  fingerprintFile,
  legacyTrustFromBundle,
  loadTrustDirectory,
  resolveLogPin,
  summarizeTrust,
  updateTrust,
  verifyRegistryFiles,
  verifyRoot,
  verifyRootUpdate,
  verifyTrustBundle,
} from './core/trustroot.mjs';
