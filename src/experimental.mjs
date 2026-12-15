/**
 * Experimental producer API — deliberately unstable.
 *
 * Everything needed to create state (init, keys, sealing, anchoring, approvals,
 * witnesses, trust pinning, workspace inspection and raw evidence tooling) is
 * exported here rather than from the package root. Signatures and behavior may
 * change in any release. Prefer the CLI for production flows; use this module
 * for custom producers and tests.
 */
export {
  POD_DIR,
  appendApproval,
  appendCheck,
  appendCommandEvent,
  appendNote,
  copyManifest,
  deriveRootFromManifest,
  explainManifest,
  initProject,
  projectRoot,
  readConfig,
  resolveManifestPath,
  sealProject,
  statePaths,
  writeConfig,
} from './core/manifest.mjs';
export {
  EVENT_VERSION,
  appendEvent,
  eventsPath,
  podDir,
  readEvents,
  summarizeEvents,
} from './core/events.mjs';
export {
  IGNORED_DIRS,
  collectArtifacts,
  inspectWorkspace,
  runGit,
  toPosix,
} from './core/workspace.mjs';
export {
  exportPublicKey,
  generateKeyPair,
  importPrivateKey,
  signPayload,
} from './core/keys.mjs';
export {
  REKOR_URLS,
  anchorManifest,
  buildHashedRekordProposal,
  defaultRekorUrl,
  ensureAnchorKey,
  fetchLogPublicKey,
} from './core/rekor.mjs';
export {
  createApproval,
  keygenApprover,
  loadApproverRegistry,
} from './core/approvals.mjs';
export {
  pinAnchorLog,
  pinRekorLog,
  saveTrust,
} from './core/trust.mjs';
export {
  keygenWitness,
  loadWitnessRegistry,
  signWitness,
} from './core/witness.mjs';
export {
  fingerprintBytes,
  keyIdOfPublicKey,
  loadCachedRoot,
  loadTrustCache,
  makeSnapshotSigned,
  makeTargetsSigned,
  makeTimestampSigned,
  saveTrustCache,
  signMetadata,
  trustCacheDir,
  validateTargets,
  verifyRootUpdate,
} from './core/trustroot.mjs';
