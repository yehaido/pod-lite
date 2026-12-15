import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { canonicalize } from '../src/core/canonical.mjs';
import { sha256Canonical, sha256Hex, sha256Text } from '../src/core/hash.mjs';
import {
  generateKeyPair,
  importPrivateKey,
  signPayload,
  verifyPayload,
} from '../src/core/keys.mjs';
import {
  appendApproval,
  appendCheck,
  appendCommandEvent,
  initProject,
  loadManifest,
  sealProject,
  verifyManifest,
} from '../src/core/manifest.mjs';
import { renderReviewHtml } from '../src/render.mjs';
import { anchorManifest, computeRoot, hashLeaf, verifyAnchor } from '../src/core/rekor.mjs';
import {
  createApproval,
  keygenApprover,
  loadApprovalChain,
  verifyApprovalChain,
} from '../src/core/approvals.mjs';
import { loadTrust, pinAnchorLog, verifyPinnedLog } from '../src/core/trust.mjs';
import {
  keygenWitness,
  loadWitnessRecord,
  signWitness,
  verifyWitnesses,
} from '../src/core/witness.mjs';

test('public API is curated and producer internals stay in experimental', async () => {
  const api = await import('../src/index.mjs');
  const experimental = await import('../src/experimental.mjs');
  const expected = [
    'POD_VERSION',
    'PodError',
    'anchorPath',
    'approvalChainPath',
    'canonicalBytes',
    'canonicalize',
    'computeRoot',
    'bootstrapRoot',
    'fingerprintFile',
    'fingerprintOf',
    'hashLeaf',
    'importPublicKey',
    'legacyTrustFromBundle',
    'loadAnchor',
    'loadApprovalChain',
    'loadManifest',
    'loadTrust',
    'loadTrustDirectory',
    'loadWitnessRecord',
    'parseCheckpoint',
    'renderReviewHtml',
    'resolveLogPin',
    'sha256Canonical',
    'sha256Hex',
    'sha256Text',
    'summarizeTrust',
    'trustPath',
    'updateTrust',
    'verifyAnchor',
    'verifyApprovalChain',
    'verifyCheckpoint',
    'verifyManifest',
    'verifyPayload',
    'verifyPinnedLog',
    'verifyRegistryFiles',
    'verifyRoot',
    'verifyRootUpdate',
    'verifyTrustBundle',
    'verifyWitnesses',
    'witnessPath',
  ].sort();
  assert.deepEqual(Object.keys(api).sort(), expected);
  assert.equal(typeof experimental.sealProject, 'function');
  assert.equal(typeof experimental.anchorManifest, 'function');
  assert.equal(typeof experimental.createApproval, 'function');
  assert.equal('sealProject' in api, false, 'producer internals must not leak into the public API');
});

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

/**
 * Run the CLI without child pipes: the DSH sandbox denies piped stdio
 * (spawn EPERM), so stdout/stderr go through regular files.
 */
function runCli(args, options = {}) {
  const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = path.join(os.tmpdir(), `pod-cli-${stamp}`);
  mkdirSync(dir, { recursive: true });
  const stdoutPath = path.join(dir, 'out.txt');
  const stderrPath = path.join(dir, 'err.txt');
  const stdoutFd = openSync(stdoutPath, 'w');
  const stderrFd = openSync(stderrPath, 'w');
  let result;
  try {
    result = spawnSync(process.execPath, [CLI, ...args], {
      stdio: ['ignore', stdoutFd, stderrFd],
      timeout: options.timeout ?? 120_000,
      windowsHide: true,
    });
  } finally {
    closeSync(stdoutFd);
    closeSync(stderrFd);
  }
  const stdout = readFileSync(stdoutPath, 'utf8');
  const stderr = readFileSync(stderrPath, 'utf8');
  rmSync(dir, { recursive: true, force: true });
  return { status: result.status, stdout, stderr };
}

async function tempProject(title = 'test delivery') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-test-'));
  await initProject(root, { title, agentName: 'test-agent', model: 'test-model' });
  return root;
}

test('canonical JSON is stable for key order and drops undefined', () => {
  const a = { b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] }, skip: undefined };
  const b = { a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 };
  assert.equal(canonicalize(a), canonicalize(b));
  assert.equal(sha256Canonical(a), sha256Canonical(b));
});

test('ed25519 payloads verify and reject tampering', () => {
  const pair = generateKeyPair();
  const key = importPrivateKey(pair.privatePem);
  const payload = { hello: 'pod', n: 1 };
  const signature = signPayload(key, payload);
  assert.equal(verifyPayload(pair.publicKeyBase64, payload, signature), true);
  assert.equal(verifyPayload(pair.publicKeyBase64, { hello: 'pod', n: 2 }, signature), false);
  assert.equal(verifyPayload(pair.publicKeyBase64, payload, 'not-base64!'), false);
});

test('seal + verify round-trip, and tampering is detected', async () => {
  const root = await tempProject('round trip');
  await writeFile(path.join(root, 'artifact.md'), 'hello pod\n', 'utf8');
  const stdoutSha256 = sha256Text('ok\n');
  await appendCommandEvent(root, {
    id: 'cmd-test',
    argv: [process.execPath, '-e', 'console.log("ok")'],
    cwd: '.',
    startedAt: new Date().toISOString(),
    durationMs: 12,
    exitCode: 0,
    stdoutSha256,
    stdoutBytes: 3,
    stderrSha256: sha256Text(''),
    stderrBytes: 0,
    replayable: true,
    stdoutPreview: 'ok\n',
    stderrPreview: '',
  });
  await appendCheck(root, { name: 'smoke', status: 'pass', detail: 'exit 0', evidenceSha256: stdoutSha256 });
  await appendApproval(root, { action: 'approve round trip', approvedBy: 'tester', scope: 'test' });

  const sealed = await sealProject(root, { artifacts: ['artifact.md'] });
  const { manifest } = sealed;
  assert.match(manifest.id, /^pod:[a-f0-9]{64}$/);
  assert.equal(manifest.podVersion, '0.1');
  assert.equal(manifest.artifacts.length, 1);
  assert.equal(manifest.commands.length, 1);
  assert.equal(manifest.checks.length, 1);
  assert.equal(manifest.approvals.length, 1);

  const loaded = await loadManifest(sealed.manifestPath);
  const verification = await verifyManifest(loaded, { root });
  assert.equal(verification.ok, true, JSON.stringify(verification.checks));

  await writeFile(path.join(root, 'artifact.md'), 'tampered\n', 'utf8');
  const badArtifact = await verifyManifest(loaded, { root });
  assert.equal(badArtifact.ok, false);
  assert.ok(badArtifact.checks.some((check) => check.name.startsWith('artifact:') && !check.ok));

  await writeFile(path.join(root, 'artifact.md'), 'hello pod\n', 'utf8');
  const signed = structuredClone(loaded);
  signed.task.title = 'a different task';
  const badId = await verifyManifest(signed, { root });
  assert.equal(badId.ok, false);
  assert.ok(badId.checks.find((check) => check.name === 'id')?.ok === false);
  assert.ok(badId.checks.find((check) => check.name === 'signature')?.ok === false);

  const forged = structuredClone(loaded);
  forged.signer.signature = Buffer.from('forged signature').toString('base64');
  const badSignature = await verifyManifest(forged, { root });
  assert.equal(badSignature.ok, false);
  assert.equal(badSignature.checks.find((check) => check.name === 'signature')?.ok, false);
});

test('replay reports matching and mismatching commands', async () => {
  const root = await tempProject('replay');
  const { runRecordedCommand } = await import('../src/cli.mjs');
  const recorded = await runRecordedCommand(root, [process.execPath, '-e', 'console.log("replay-ok")'], {
    replayable: true,
  });
  assert.equal(recorded.exitCode, 0);
  const sealed = await sealProject(root, {});
  const ok = await verifyManifest(sealed.manifest, { root, replay: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.replayed.length, 1);
  assert.equal(ok.replayed[0].ok, true);

  const forged = structuredClone(sealed.manifest);
  forged.commands[0].stdoutSha256 = sha256Text('something else');
  const bad = await verifyManifest(forged, { root, replay: true, strict: true });
  assert.equal(bad.ok, false);
  assert.equal(bad.replayed[0].ok, false);
});

test('render produces a self-contained review page', async () => {
  const root = await tempProject('render review');
  await writeFile(path.join(root, 'report.md'), '# report\n', 'utf8');
  const sealed = await sealProject(root, { artifacts: ['report.md'] });
  const verification = await verifyManifest(sealed.manifest, { root });
  const html = renderReviewHtml(sealed.manifest, verification);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('lang="en"'));
  assert.ok(html.includes(sealed.manifest.id));
  assert.ok(html.includes('render review'));
  assert.ok(html.includes('report.md'));
  assert.ok(!html.includes('<script'));
  const zhHtml = renderReviewHtml(sealed.manifest, verification, { lang: 'zh' });
  assert.ok(zhHtml.includes('lang="zh-CN"'));
  assert.ok(zhHtml.includes('已验证'));
});

test('DSH plugin contract: session events become hash-consistent JSONL evidence', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-plugin-'));
  const listeners = new Map();
  const ctx = {
    on(name, listener) {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    effect(callback) {
      return callback();
    },
    logger: { warn() {} },
  };
  const { apply } = await import('../plugin/index.js');
  apply(ctx, { dir: '.pod', maxPreviewBytes: 64 });
  assert.ok(listeners.has('session/event'));

  const session = {
    id: 'sess-test',
    header: { cwd: root },
    requestContext: () => ({ provider: 'deepseek', model: 'flash' }),
  };
  const emit = (type, seq, data) =>
    listeners.get('session/event')(session, { type, seq, time: 1_700_000_000_000 + seq, data });

  const args = '{"path":"a.txt"}';
  emit('tool/call', 1, { turn: 1, step: 1, callId: 'c1', name: 'read_file', arguments: args });
  emit('tool/result', 2, {
    turn: 1,
    step: 1,
    message: {
      role: 'tool',
      toolCallId: 'c1',
      content: [{ type: 'text', text: 'hello' }],
      source: { kind: 'tool', callId: 'c1' },
    },
  });
  emit('assistant/message', 3, {
    turn: 1,
    step: 1,
    usage: { inputTokens: 12, outputTokens: 7 },
    message: { source: { provider: 'deepseek', model: 'flash' } },
  });
  emit('turn/end', 4, { turn: 1, reason: { kind: 'completed' } });
  emit('step/start', 5, { turn: 1, step: 1 });

  const lines = await waitForJsonLines(path.join(root, '.pod', 'events.jsonl'), 4);
  assert.deepEqual(
    lines.map((line) => line.kind),
    ['tool_call', 'tool_result', 'usage', 'turn_end'],
  );
  assert.equal(lines[0].argsSha256, sha256Text(args));
  assert.equal(lines[0].argsTruncated, false);
  assert.equal(lines[1].outputSha256, sha256Text(canonicalize([{ type: 'text', text: 'hello' }])));
  assert.equal(lines[1].outputTruncated, false);
  assert.equal(lines[2].inputTokens, 12);
  assert.equal(lines[2].outputTokens, 7);
  assert.ok(Buffer.byteLength(lines[0].argsPreview, 'utf8') <= 64);

  await initProject(root, { title: 'plugin evidence' });
  const sealed = await sealProject(root, {});
  assert.equal(sealed.manifest.tools.length, 1);
  assert.equal(sealed.manifest.tools[0].tool, 'read_file');
  assert.equal(sealed.manifest.tools[0].argsSha256, sha256Text(args));
  assert.equal(sealed.manifest.cost.tokensIn, 12);
  const verification = await verifyManifest(sealed.manifest, { root });
  assert.equal(verification.ok, true);

  const disabled = new Map();
  apply(
    { on: (name, listener) => disabled.set(name, listener), effect: (callback) => callback(), logger: { warn() {} } },
    { enabled: false },
  );
  assert.equal(disabled.size, 0);
});

async function waitForJsonLines(filePath, count) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (existsSync(filePath)) {
      const text = readFileSync(filePath, 'utf8').trim();
      const lines = text ? text.split(/\r?\n/) : [];
      if (lines.length >= count) return lines.map((line) => JSON.parse(line));
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${count} event lines in ${filePath}`);
}

// ---------------------------------------------------------------------------
// Rekor anchoring
// ---------------------------------------------------------------------------

function hashNode(leftHex, rightHex) {
  return createHash('sha256')
    .update(Buffer.from([1]))
    .update(Buffer.from(leftHex, 'hex'))
    .update(Buffer.from(rightHex, 'hex'))
    .digest('hex');
}

function buildPerfectTree(leafHashes) {
  const levels = [leafHashes];
  while (levels.at(-1).length > 1) {
    const previous = levels.at(-1);
    const next = [];
    for (let index = 0; index < previous.length; index += 2) {
      next.push(hashNode(previous[index], previous[index + 1]));
    }
    levels.push(next);
  }
  return levels;
}

function proofFor(levels, leafIndex) {
  const hashes = [];
  let index = leafIndex;
  for (let level = 0; level < levels.length - 1; level += 1) {
    hashes.push(levels[level][index ^ 1]);
    index = Math.floor(index / 2);
  }
  return hashes;
}

test('RFC 6962 inclusion proof reconstruction matches a synthetic tree', () => {
  const leaves = [0, 1, 2, 3, 4, 5, 6, 7].map((index) => hashLeaf(Buffer.from(`leaf-${index}`)));
  const levels = buildPerfectTree(leaves);
  const root = levels.at(-1)[0];
  const proof = proofFor(levels, 3);
  assert.equal(computeRoot(3, 8, leaves[3], proof), root);
  assert.throws(() => computeRoot(3, 8, leaves[3], proof.slice(0, 1)));
});

function mockRekorFetch(leafIndex = 3) {
  const { privateKey: logKey, publicKey: logPublic } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const logPublicPem = logPublic.export({ type: 'spki', format: 'pem' });
  const logKeySha256 = sha256Hex(logPublic.export({ type: 'spki', format: 'der' }));
  const logKeyHash = logKeySha256.slice(0, 8);
  const integratedTime = 1_765_000_000;
  return async (url, options = {}) => {
    if (!options.method || options.method === 'GET') {
      if (String(url).endsWith('/api/v1/log/publicKey')) {
        return { ok: true, status: 200, text: async () => logPublicPem };
      }
      throw new Error(`unexpected GET ${url}`);
    }
    const proposal = JSON.parse(options.body);
    const body = Buffer.from(JSON.stringify(proposal));
    const leaves = [0, 1, 2, 3, 4, 5, 6, 7].map((index) =>
      index === leafIndex ? hashLeaf(body) : hashLeaf(Buffer.from(`other-${index}`)));
    const levels = buildPerfectTree(leaves);
    const rootHash = levels.at(-1)[0];
    const treeSize = 8;
    const setPayload = {
      body: body.toString('base64'),
      integratedTime,
      logID: logKeySha256,
      logIndex: leafIndex,
    };
    const signedEntryTimestamp = cryptoSign(
      'sha256',
      Buffer.from(canonicalize(setPayload), 'utf8'),
      logKey,
    ).toString('base64');
    const noteText = `rekor.sigstage.dev - 1\n${treeSize}\n${Buffer.from(rootHash, 'hex').toString('base64')}\n`;
    const noteSignature = cryptoSign('sha256', Buffer.from(noteText, 'utf8'), logKey);
    const checkpoint = `${noteText}\n— rekor.sigstage.dev ${Buffer.concat([Buffer.from(logKeyHash, 'hex'), noteSignature]).toString('base64')}\n`;
    const data = {
      'mock-uuid-1234': {
        body: body.toString('base64'),
        integratedTime,
        logID: logKeySha256,
        logIndex: leafIndex,
        verification: {
          inclusionProof: {
            hashes: proofFor(levels, leafIndex),
            rootHash,
            treeSize,
            logIndex: leafIndex,
            checkpoint,
          },
          signedEntryTimestamp,
        },
      },
    };
    return {
      ok: true,
      status: 201,
      text: async () => JSON.stringify(data),
      json: async () => data,
    };
  };
}

test('Rekor anchor: dry-run proposal, mock log entry, verification and tamper detection', async () => {
  const root = await tempProject('anchor test');
  await writeFile(path.join(root, 'artifact.txt'), 'anchor me\n', 'utf8');
  const sealed = await sealProject(root, { artifacts: ['artifact.txt'] });
  const manifestBytes = await readFile(sealed.manifestPath);

  const dryRun = await anchorManifest({
    root,
    manifestPath: sealed.manifestPath,
    manifest: sealed.manifest,
    url: 'https://rekor.example',
    dryRun: true,
  });
  assert.equal(dryRun.proposal.kind, 'hashedrekord');
  assert.equal(dryRun.proposal.spec.data.hash.value, sha256Hex(manifestBytes));
  const publicPem = Buffer.from(dryRun.proposal.spec.signature.publicKey.content, 'base64').toString('utf8');
  assert.equal(
    cryptoVerify(
      'sha256',
      manifestBytes,
      createPublicKey(publicPem),
      Buffer.from(dryRun.proposal.spec.signature.content, 'base64'),
    ),
    true,
  );

  const anchored = await anchorManifest({
    root,
    manifestPath: sealed.manifestPath,
    manifest: sealed.manifest,
    url: 'https://rekor.example',
    fetchImpl: mockRekorFetch(3),
  });
  assert.equal(anchored.anchor.rekor.uuid, 'mock-uuid-1234');

  const verification = await verifyAnchor({ manifest: sealed.manifest, manifestPath: sealed.manifestPath, anchor: anchored.anchor });
  assert.equal(verification.ok, true, JSON.stringify(verification.checks));

  const badProof = structuredClone(anchored.anchor);
  badProof.rekor.inclusionProof.hashes[0] = '0'.repeat(64);
  assert.equal((await verifyAnchor({ manifest: sealed.manifest, manifestPath: sealed.manifestPath, anchor: badProof })).ok, false);

  const badBody = structuredClone(anchored.anchor);
  const bodyJson = JSON.parse(Buffer.from(badBody.rekor.body, 'base64').toString('utf8'));
  bodyJson.spec.signature.content = Buffer.from('forged signature').toString('base64');
  badBody.rekor.body = Buffer.from(JSON.stringify(bodyJson)).toString('base64');
  assert.equal((await verifyAnchor({ manifest: sealed.manifest, manifestPath: sealed.manifestPath, anchor: badBody })).ok, false);

  const badSet = structuredClone(anchored.anchor);
  badSet.rekor.signedEntryTimestamp = Buffer.from('forged set').toString('base64');
  assert.equal((await verifyAnchor({ manifest: sealed.manifest, manifestPath: sealed.manifestPath, anchor: badSet })).ok, false);

  const badCheckpoint = structuredClone(anchored.anchor);
  badCheckpoint.rekor.inclusionProof.checkpoint = badCheckpoint.rekor.inclusionProof.checkpoint.replace(
    /\n([A-Za-z0-9+/=]+)\n\n/,
    `\n${Buffer.from('00'.repeat(32), 'hex').toString('base64')}\n\n`,
  );
  assert.equal((await verifyAnchor({ manifest: sealed.manifest, manifestPath: sealed.manifestPath, anchor: badCheckpoint })).ok, false);

  await writeFile(sealed.manifestPath, `${manifestBytes.toString('utf8')}\n`, 'utf8');
  assert.equal((await verifyAnchor({ manifest: sealed.manifest, manifestPath: sealed.manifestPath, anchor: anchored.anchor })).ok, false);
  await writeFile(sealed.manifestPath, manifestBytes);
});

// ---------------------------------------------------------------------------
// Multi-signature approvals
// ---------------------------------------------------------------------------

test('multi-signature chain: threshold, required roles, ordering and tamper detection', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-approvals-'));
  await initProject(root, {
    title: 'approval chain test',
    approvalThreshold: 2,
    approvalRoles: ['reviewer', 'maintainer'],
    approvalRequireRoles: ['maintainer'],
  });
  await writeFile(path.join(root, 'artifact.txt'), 'approve me\n', 'utf8');
  const sealed = await sealProject(root, { artifacts: ['artifact.txt'] });
  const manifestPath = sealed.manifestPath;
  const manifest = sealed.manifest;

  await keygenApprover({ root, name: 'alice', role: 'reviewer' });
  await keygenApprover({ root, name: 'bob', role: 'maintainer' });

  await createApproval({ root, manifestPath, manifest, by: 'alice', action: 'review plan', scope: 'merge' });
  let chain = await loadApprovalChain(root, manifest.id);
  let verification = await verifyApprovalChain({ root, manifestPath, manifest, chain });
  assert.equal(verification.ok, false, 'one of two approvals must be pending');
  assert.equal(verification.summary.distinctApprovers, 1);

  await createApproval({ root, manifestPath, manifest, by: 'bob', action: 'approve merge', scope: 'merge' });
  chain = await loadApprovalChain(root, manifest.id);
  verification = await verifyApprovalChain({ root, manifestPath, manifest, chain });
  assert.equal(verification.ok, true, JSON.stringify(verification.checks));
  assert.equal(verification.summary.distinctApprovers, 2);

  const badSignature = structuredClone(chain);
  badSignature.approvals[1].signature = Buffer.from('forged').toString('base64');
  assert.equal((await verifyApprovalChain({ root, manifestPath, manifest, chain: badSignature })).ok, false);

  const reordered = structuredClone(chain);
  reordered.approvals.reverse();
  assert.equal((await verifyApprovalChain({ root, manifestPath, manifest, chain: reordered })).ok, false);

  const downgradedPolicy = structuredClone(chain);
  downgradedPolicy.policy.threshold = 1;
  downgradedPolicy.policy.requireRoles = [];
  assert.equal((await verifyApprovalChain({ root, manifestPath, manifest, chain: downgradedPolicy })).ok, false);

  const changedManifest = `${await readFile(manifestPath, 'utf8')}\n`;
  await writeFile(manifestPath, changedManifest, 'utf8');
  assert.equal((await verifyApprovalChain({ root, manifestPath, manifest, chain })).ok, false);
});

test('CLI: init accepts approval policy and anchor --dry-run emits a hashedrekord proposal', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pod-cli-anchor-'));
  const init = runCli(['init', '--dir', root, '--title', 'cli anchor', '--threshold', '2', '--roles', 'reviewer,maintainer', '--require-role', 'maintainer']);
  assert.equal(init.status, 0, init.stderr);
  await writeFile(path.join(root, 'artifact.txt'), 'cli anchor\n', 'utf8');
  const seal = runCli(['seal', '--dir', root, '--artifact', 'artifact.txt']);
  assert.equal(seal.status, 0, seal.stderr);
  const anchor = runCli(['anchor', 'latest', '--dir', root, '--dry-run', '--json']);
  assert.equal(anchor.status, 0, anchor.stderr);
  const parsed = JSON.parse(anchor.stdout);
  assert.equal(parsed.proposal.kind, 'hashedrekord');
  assert.match(parsed.proposal.spec.data.hash.value, /^[a-f0-9]{64}$/);
});

test('pinned Rekor log trust: pin from anchor, verify, tamper detection', async () => {
  const root = await tempProject('trust pin');
  await writeFile(path.join(root, 'artifact.txt'), 'trust me\n', 'utf8');
  const sealed = await sealProject(root, { artifacts: ['artifact.txt'] });
  const anchored = await anchorManifest({
    root,
    manifestPath: sealed.manifestPath,
    manifest: sealed.manifest,
    url: 'https://rekor.example',
    fetchImpl: mockRekorFetch(3),
  });

  const pinned = await pinAnchorLog({ root, anchor: anchored.anchor, note: 'unit test pin' });
  assert.equal(pinned.pin.logID, anchored.anchor.logKeySha256);
  assert.equal(pinned.pin.keyHash, anchored.anchor.logKeyHash);

  const trust = await loadTrust(root);
  assert.equal(trust.pins.length, 1);
  const verified = await verifyPinnedLog({ anchor: anchored.anchor, trust });
  assert.equal(verified.ok, true, JSON.stringify(verified.checks));

  const tampered = structuredClone(trust);
  tampered.pins[0].logID = '0'.repeat(64);
  assert.equal((await verifyPinnedLog({ anchor: anchored.anchor, trust: tampered })).ok, false);
  assert.equal((await verifyPinnedLog({ anchor: anchored.anchor, trust: { v: 1, pins: [] } })).ok, false);
});

test('witness co-signatures: sign checkpoint, threshold and tamper detection', async () => {
  const root = await tempProject('witness test');
  await writeFile(path.join(root, 'artifact.txt'), 'witness me\n', 'utf8');
  const sealed = await sealProject(root, { artifacts: ['artifact.txt'] });
  const anchored = await anchorManifest({
    root,
    manifestPath: sealed.manifestPath,
    manifest: sealed.manifest,
    url: 'https://rekor.example',
    fetchImpl: mockRekorFetch(3),
  });

  await keygenWitness({ root, name: 'w1', role: 'witness' });
  await keygenWitness({ root, name: 'w2', role: 'witness' });
  const signed = await signWitness({ root, manifest: sealed.manifest, anchor: anchored.anchor, by: 'w1' });
  assert.equal(signed.record.witnesses.length, 1);
  let record = await loadWitnessRecord(root, sealed.manifest.id);
  let result = await verifyWitnesses({ root, manifest: sealed.manifest, anchor: anchored.anchor, record, threshold: 1 });
  assert.equal(result.ok, true, JSON.stringify(result.checks));
  result = await verifyWitnesses({ root, manifest: sealed.manifest, anchor: anchored.anchor, record, threshold: 2 });
  assert.equal(result.ok, false);

  await signWitness({ root, manifest: sealed.manifest, anchor: anchored.anchor, by: 'w2' });
  record = await loadWitnessRecord(root, sealed.manifest.id);
  result = await verifyWitnesses({ root, manifest: sealed.manifest, anchor: anchored.anchor, record, threshold: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.summary.distinctWitnesses, 2);

  const badSignature = structuredClone(record);
  badSignature.witnesses[0].signature = Buffer.from('forged').toString('base64');
  assert.equal((await verifyWitnesses({ root, manifest: sealed.manifest, anchor: anchored.anchor, record: badSignature, threshold: 1 })).ok, false);

  const badCheckpoint = structuredClone(record);
  badCheckpoint.rootHash = '0'.repeat(64);
  assert.equal((await verifyWitnesses({ root, manifest: sealed.manifest, anchor: anchored.anchor, record: badCheckpoint, threshold: 1 })).ok, false);
});

test('CLI demo runs end-to-end and verifies', () => {
  const result = runCli(['demo']);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /verified\s+yes/);
  const manifestPath = result.stdout.match(/manifest\s+(.+manifest\.json|.+\.json)/)?.[1]?.trim();
  assert.ok(manifestPath, result.stdout);
  const verify = runCli(['verify', manifestPath, '--json']);
  assert.equal(verify.status, 0, verify.stderr);
  const parsed = JSON.parse(verify.stdout);
  assert.equal(parsed.ok, true);
});

test('CLI check reflects a failing command in its exit code', async () => {
  const root = await tempProject('cli check');
  const result = runCli([
    'check',
    '--dir',
    root,
    '--name',
    'failing-check',
    '--',
    process.execPath,
    '-e',
    'process.exit(3)',
  ]);
  assert.equal(result.status, 1);
  const events = (await readFile(path.join(root, '.pod', 'events.jsonl'), 'utf8'))
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const check = events.find((event) => event.kind === 'check');
  assert.equal(check.status, 'fail');
  assert.equal(check.name, 'failing-check');
});
