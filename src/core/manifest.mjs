import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { canonicalize } from './canonical.mjs';
import { sha256Canonical, sha256File, sha256Text } from './hash.mjs';
import { appendEvent, readEvents, summarizeEvents } from './events.mjs';
import { collectArtifacts, inspectWorkspace } from './workspace.mjs';
import {
  exportPublicKey,
  fingerprintOf,
  generateKeyPair,
  importPrivateKey,
  importPublicKey,
  signPayload,
  verifyPayload,
} from './keys.mjs';
import { createPublicKey } from 'node:crypto';

export const POD_VERSION = '0.1';
export const POD_DIR = '.pod';

export class PodError extends Error {
  constructor(message, code = 'EPOD') {
    super(message);
    this.name = 'PodError';
    this.code = code;
  }
}

export function projectRoot(root = process.cwd()) {
  return path.resolve(root);
}

export function statePaths(root = process.cwd()) {
  const base = path.join(projectRoot(root), POD_DIR);
  return {
    base,
    config: path.join(base, 'config.json'),
    key: path.join(base, 'keys', 'ed25519.pem'),
    manifests: path.join(base, 'manifests'),
    latest: path.join(base, 'latest.json'),
    events: path.join(base, 'events.jsonl'),
  };
}

export async function readConfig(root = process.cwd()) {
  const paths = statePaths(root);
  let text;
  try {
    text = await readFile(paths.config, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new PodError(`not a PoD project: ${paths.config} is missing. Run "pod-lite init" first.`, 'ENOENT');
    }
    throw error;
  }
  return JSON.parse(text);
}

export async function writeConfig(root, config) {
  const paths = statePaths(root);
  await mkdir(paths.base, { recursive: true });
  await writeFile(paths.config, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

export async function initProject(root = process.cwd(), options = {}) {
  const resolvedRoot = projectRoot(root);
  const paths = statePaths(resolvedRoot);
  await mkdir(paths.manifests, { recursive: true });
  await mkdir(path.dirname(paths.key), { recursive: true });

  let privatePem = null;
  try {
    privatePem = await readFile(paths.key, 'utf8');
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  let fingerprint;
  if (!privatePem || options.force) {
    const pair = generateKeyPair();
    privatePem = pair.privatePem;
    fingerprint = pair.fingerprint;
    await writeFile(paths.key, privatePem, { encoding: 'utf8', mode: 0o600 });
    await chmod(paths.key, 0o600).catch(() => {});
  } else {
    fingerprint = fingerprintOf(exportPublicKey(createPublicKey(importPrivateKey(privatePem))));
  }

  const config = {
    podVersion: POD_VERSION,
    version: 1,
    createdAt: new Date().toISOString(),
    keyFile: '.pod/keys/ed25519.pem',
    keyFingerprint: fingerprint,
    task: {
      id: options.taskId ?? `task-${sha256Text(options.title ?? path.basename(resolvedRoot)).slice(0, 12)}`,
      title: options.title ?? path.basename(resolvedRoot),
      source: options.source ?? 'manual',
      promptSha256: null,
    },
    agent: {
      name: options.agentName ?? 'unknown-agent',
      version: options.agentVersion ?? '0.0.0',
      harness: options.harness ?? 'manual',
      model: options.model ?? 'unknown',
    },
    approvalPolicy: {
      threshold: Number.isInteger(options.approvalThreshold) && options.approvalThreshold > 0
        ? options.approvalThreshold
        : 1,
      roles: Array.isArray(options.approvalRoles) ? options.approvalRoles : [],
      requireRoles: Array.isArray(options.approvalRequireRoles) ? options.approvalRequireRoles : [],
    },
    artifacts: options.artifacts ?? [],
    previewBytes: options.previewBytes ?? 2048,
  };
  await writeConfig(resolvedRoot, config);
  return { root: resolvedRoot, config, paths };
}

export async function appendApproval(root, { action, approvedBy = 'user', scope = 'task', note = '' }) {
  const event = await appendEvent(root, {
    kind: 'approval',
    id: `ap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    action,
    approvedBy,
    scope,
    note,
  });
  return event;
}

export async function appendNote(root, text) {
  return appendEvent(root, { kind: 'note', text });
}

export async function appendCheck(root, { name, status, detail = '', evidenceSha256 = null }) {
  return appendEvent(root, {
    kind: 'check',
    id: `check-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    status,
    detail,
    evidenceSha256,
  });
}

export async function appendCommandEvent(root, event) {
  return appendEvent(root, { kind: 'command', ...event });
}

export async function sealProject(root = process.cwd(), options = {}) {
  const resolvedRoot = projectRoot(root);
  const config = await readConfig(resolvedRoot);
  const paths = statePaths(resolvedRoot);
  const events = await readEvents(resolvedRoot);
  const summary = summarizeEvents(events);
  const workspaceInfo = await inspectWorkspace(resolvedRoot);
  const artifacts = await collectArtifacts(resolvedRoot, [
    ...(config.artifacts ?? []),
    ...(options.artifacts ?? []),
  ]);

  const diff = workspaceInfo.workspace.gitRepo
    ? workspaceInfo.diff
    : nonGitDiff(artifacts);

  const commands = events
    .filter((event) => event.kind === 'command')
    .map((event) => ({
      id: event.id ?? `cmd-${event.ts ?? 0}`,
      argv: Array.isArray(event.argv) ? event.argv : [],
      cwd: event.cwd ?? '.',
      startedAt: new Date(event.ts ?? Date.now()).toISOString(),
      durationMs: Number(event.durationMs ?? 0),
      exitCode: typeof event.exitCode === 'number' ? event.exitCode : null,
      stdoutSha256: event.stdoutSha256 ?? sha256Text(''),
      stdoutBytes: Number(event.stdoutBytes ?? 0),
      stderrSha256: event.stderrSha256 ?? sha256Text(''),
      stderrBytes: Number(event.stderrBytes ?? 0),
      replayable: Boolean(event.replayable),
      stdoutPreview: event.stdoutPreview ?? '',
      stderrPreview: event.stderrPreview ?? '',
    }));

  const checks = events
    .filter((event) => event.kind === 'check')
    .map((event) => ({
      name: event.name ?? 'check',
      status: event.status === 'fail' ? 'fail' : event.status === 'skip' ? 'skip' : 'pass',
      detail: event.detail ?? '',
      evidenceSha256: event.evidenceSha256 ?? null,
    }));

  const tools = collectTools(events);

  const approvals = events
    .filter((event) => event.kind === 'approval')
    .map((event) => ({
      id: event.id ?? `ap-${event.ts ?? 0}`,
      action: event.action ?? 'approved',
      approvedBy: event.approvedBy ?? 'unknown',
      at: new Date(event.ts ?? Date.now()).toISOString(),
      scope: event.scope ?? 'task',
      note: event.note ?? '',
    }));

  const createdAt = new Date().toISOString();
  const title = options.title ?? config.task?.title ?? path.basename(resolvedRoot);
  const taskId = config.task?.id ?? `task-${sha256Text(title).slice(0, 12)}`;
  const agent = {
    name: options.agentName ?? config.agent?.name ?? 'unknown-agent',
    version: options.agentVersion ?? config.agent?.version ?? '0.0.0',
    harness: options.harness ?? config.agent?.harness ?? 'manual',
    model: options.model ?? config.agent?.model ?? 'unknown',
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
  };

  const unsigned = {
    podVersion: POD_VERSION,
    createdAt,
    task: {
      id: taskId,
      title,
      source: options.source ?? config.task?.source ?? 'manual',
      promptSha256: options.promptSha256 ?? config.task?.promptSha256 ?? null,
    },
    agent,
    workspace: workspaceInfo.workspace,
    diff,
    commands,
    tools,
    artifacts: artifacts.map(({ absolute, ...artifact }) => artifact),
    checks,
    approvals,
    cost: {
      tokensIn: summary.tokensIn,
      tokensOut: summary.tokensOut,
      usd: options.usd ?? null,
      wallClockMs: summary.wallClockMs,
    },
    environment: {
      os: process.platform,
      arch: process.arch,
      node: process.version,
      cwd: '.',
    },
    ...(options.note ? { note: options.note } : {}),
    ...(config.links ? { links: config.links } : {}),
  };

  const id = `pod:${sha256Canonical(unsigned)}`;
  const privatePem = await readFile(paths.key, 'utf8');
  const privateKey = importPrivateKey(privatePem);
  const publicKey = exportPublicKey(createPublicKey(privateKey));
  const expectedFingerprint = config.keyFingerprint;
  if (expectedFingerprint && fingerprintOf(publicKey) !== expectedFingerprint) {
    throw new PodError('key fingerprint does not match .pod/config.json; re-run "pod-lite init --force" or restore the key', 'EKEY');
  }
  const signature = signPayload(privateKey, { id, ...unsigned });
  const manifest = {
    id,
    ...unsigned,
    signer: {
      alg: 'ed25519',
      publicKey,
      signature,
      signedAt: createdAt,
    },
  };

  await mkdir(paths.manifests, { recursive: true });
  const short = id.slice(4, 16);
  const manifestPath = options.out
    ? path.resolve(resolvedRoot, options.out)
    : path.join(paths.manifests, `${short}.json`);
  await mkdir(path.dirname(manifestPath), { recursive: true });
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(manifestPath, serialized, 'utf8');
  if (!options.out) {
    await writeFile(paths.latest, serialized, 'utf8');
  }

  return { manifest, manifestPath, latestPath: paths.latest, summary };
}

/**
 * Pair the raw tool_call/tool_result evidence captured by the DSH plugin into
 * one bounded entry per call. Unknown/unpaired calls are kept so a receipt can
 * show that a tool ran even if its result was never observed.
 */
function collectTools(events) {
  const byCall = new Map();
  for (const event of events) {
    if (event.kind !== 'tool_call' && event.kind !== 'tool_result') continue;
    const key = event.callId || `call-${event.seq ?? event.ts ?? byCall.size}`;
    if (event.kind === 'tool_call') {
      byCall.set(key, {
        callId: event.callId ?? '',
        tool: event.tool ?? 'unknown',
        argsSha256: event.argsSha256 ?? null,
        startedAt: new Date(event.ts ?? Date.now()).toISOString(),
        finishedAt: null,
        outputSha256: null,
        isError: null,
      });
      continue;
    }
    const existing = byCall.get(key) ?? {
      callId: event.callId ?? '',
      tool: event.tool ?? 'unknown',
      argsSha256: null,
      startedAt: new Date(event.ts ?? Date.now()).toISOString(),
      finishedAt: null,
      outputSha256: null,
      isError: null,
    };
    existing.finishedAt = new Date(event.ts ?? Date.now()).toISOString();
    existing.outputSha256 = event.outputSha256 ?? null;
    existing.isError = Boolean(event.isError);
    byCall.set(key, existing);
  }
  return [...byCall.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function nonGitDiff(artifacts) {
  const files = artifacts.map((artifact) => ({
    path: artifact.path,
    status: 'added',
    additions: 0,
    deletions: 0,
    sha256: artifact.sha256,
  }));
  return {
    patchSha256: sha256Text(files.map((file) => `${file.path}:${file.sha256}`).join('\n')),
    files,
  };
}

export function resolveManifestPath(root, reference = 'latest') {
  if (!reference || reference === 'latest') return statePaths(root).latest;
  return path.isAbsolute(reference) ? reference : path.resolve(root, reference);
}

export function deriveRootFromManifest(manifestPath) {
  const absolute = path.resolve(manifestPath);
  const dir = path.dirname(absolute);
  if (path.basename(dir) === 'manifests' && path.basename(path.dirname(dir)) === POD_DIR) {
    return path.dirname(path.dirname(dir));
  }
  if (path.basename(dir) === POD_DIR) return path.dirname(dir);
  return process.cwd();
}

export async function loadManifest(manifestPath) {
  const text = await readFile(path.resolve(manifestPath), 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new PodError(`manifest is not valid JSON: ${manifestPath}`, 'EJSON');
  }
}

export function manifestPayload(manifest) {
  const { id, signer, ...unsigned } = manifest;
  return { id, unsigned };
}

const REQUIRED_FIELDS = [
  'podVersion',
  'id',
  'createdAt',
  'task',
  'agent',
  'workspace',
  'diff',
  'commands',
  'artifacts',
  'checks',
  'approvals',
  'cost',
  'environment',
  'signer',
];

export async function verifyManifest(manifest, options = {}) {
  const root = projectRoot(options.root ?? process.cwd());
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail ?? '' });

  const missing = REQUIRED_FIELDS.filter((field) => !(field in manifest));
  add('format', missing.length === 0 && manifest.podVersion === POD_VERSION,
    missing.length === 0
      ? `pod v${manifest.podVersion}`
      : `missing fields: ${missing.join(', ')}`);

  let idOk = false;
  let idDetail = '';
  try {
    const { id, unsigned } = manifestPayload(manifest);
    const recomputed = `pod:${sha256Canonical(unsigned)}`;
    idOk = recomputed === id;
    idDetail = idOk ? id : `expected ${recomputed}`;
  } catch (error) {
    idDetail = error instanceof Error ? error.message : String(error);
  }
  add('id', idOk, idDetail);

  const signer = manifest.signer ?? {};
  let signatureOk = false;
  let signatureDetail = '';
  try {
    const { id, unsigned } = manifestPayload(manifest);
    signatureOk = verifyPayload(signer.publicKey, { id, ...unsigned }, signer.signature);
    signatureDetail = signatureOk ? fingerprintOf(signer.publicKey) : 'ed25519 signature does not match payload';
  } catch (error) {
    signatureDetail = error instanceof Error ? error.message : String(error);
  }
  add('signature', signatureOk, signatureDetail);

  const artifactResults = [];
  for (const artifact of manifest.artifacts ?? []) {
    const absolute = path.resolve(root, artifact.path);
    try {
      const actual = await sha256File(absolute);
      const ok = actual === artifact.sha256;
      artifactResults.push({ path: artifact.path, ok });
      add(`artifact:${artifact.path}`, ok, ok ? 'sha256 match' : `sha256 ${actual}`);
    } catch (error) {
      artifactResults.push({ path: artifact.path, ok: false });
      add(`artifact:${artifact.path}`, false, error instanceof Error ? error.message : String(error));
    }
  }
  add('artifacts', artifactResults.every((result) => result.ok),
    `${artifactResults.filter((result) => result.ok).length}/${artifactResults.length} hashed files verified`);

  const diffResults = [];
  for (const file of manifest.diff?.files ?? []) {
    if (!file.sha256 || file.status === 'deleted') continue;
    const absolute = path.resolve(root, file.path);
    try {
      const actual = await sha256File(absolute);
      diffResults.push({ path: file.path, ok: actual === file.sha256 });
    } catch {
      diffResults.push({ path: file.path, ok: false });
    }
  }
  add('diff', diffResults.every((result) => result.ok),
    `${diffResults.filter((result) => result.ok).length}/${diffResults.length} changed files match`);

  let replayed = [];
  if (options.replay) {
    replayed = replayCommands(manifest, root, options);
    for (const entry of replayed) {
      add(`replay:${entry.argv.join(' ')}`, entry.ok, entry.detail);
    }
  }

  const ok = checks.every((check) => check.ok);
  return {
    ok,
    checks,
    artifacts: artifactResults,
    diff: diffResults,
    replayed,
    fingerprint: signer.publicKey ? fingerprintOf(signer.publicKey) : null,
  };
}

function replayCommands(manifest, root, options) {
  const results = [];
  const tempDir = path.join(root, '.pod', 'tmp');
  mkdirSync(tempDir, { recursive: true });
  for (const command of manifest.commands ?? []) {
    if (!command.replayable) continue;
    if (!Array.isArray(command.argv) || command.argv.length === 0) continue;
    const [bin, ...args] = command.argv;
    const started = Date.now();
    const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const stdoutPath = path.join(tempDir, `replay-${stamp}.out`);
    const stderrPath = path.join(tempDir, `replay-${stamp}.err`);
    const stdoutFd = openSync(stdoutPath, 'w');
    const stderrFd = openSync(stderrPath, 'w');
    let child;
    try {
      // File-backed stdio keeps replay working where child pipes are denied.
      child = spawnSync(bin, args, {
        cwd: path.resolve(root, command.cwd || '.'),
        stdio: ['ignore', stdoutFd, stderrFd],
        windowsHide: true,
        timeout: options.timeoutMs ?? 120_000,
      });
    } finally {
      closeSync(stdoutFd);
      closeSync(stderrFd);
    }
    const stdout = readFileSync(stdoutPath, 'utf8');
    readFileSync(stderrPath, 'utf8');
    rmSync(stdoutPath, { force: true });
    rmSync(stderrPath, { force: true });
    const okExit = child.status === command.exitCode;
    const okStdout = !options.strict || sha256Text(stdout) === command.stdoutSha256;
    results.push({
      argv: command.argv,
      ok: okExit && okStdout,
      detail: `exit ${child.status} (recorded ${command.exitCode}); stdout ${sha256Text(stdout).slice(0, 12)} (${Math.max(0, Date.now() - started)}ms)`,
      stdoutSha256: sha256Text(stdout),
      recordedStdoutSha256: command.stdoutSha256,
    });
  }
  return results;
}

export async function copyManifest(manifestPath, destination) {
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(manifestPath, destination);
}

export function explainManifest(manifest) {
  return {
    id: manifest.id,
    title: manifest.task?.title,
    createdAt: manifest.createdAt,
    agent: manifest.agent,
    commands: manifest.commands?.length ?? 0,
    tools: manifest.tools?.length ?? 0,
    artifacts: manifest.artifacts?.length ?? 0,
    checks: manifest.checks ?? [],
    approvals: manifest.approvals?.length ?? 0,
    canonicalBytes: Buffer.byteLength(canonicalize(manifest), 'utf8'),
  };
}
