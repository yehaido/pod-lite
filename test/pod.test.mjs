import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { canonicalize } from '../src/core/canonical.mjs';
import { sha256Canonical, sha256Text } from '../src/core/hash.mjs';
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
  assert.ok(html.includes(sealed.manifest.id));
  assert.ok(html.includes('render review'));
  assert.ok(html.includes('report.md'));
  assert.ok(!html.includes('<script'));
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
  assert.equal(lines[1].outputSha256, sha256Text(canonicalize([{ type: 'text', text: 'hello' }])));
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
