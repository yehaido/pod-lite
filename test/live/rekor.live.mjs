/**
 * Live Rekor integration test. Off by default: it writes a permanent entry to
 * the selected transparency log, which cannot be deleted.
 *
 *   POD_LIVE_REKOR=1 [POD_REKOR_URL=https://rekor.sigstage.dev] npm run test:live
 *
 * Staging is the default; point POD_REKOR_URL at a disposable/self-hosted log
 * for CI experiments. Never run this against a log you do not own in a loop.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initProject, sealProject } from '../../src/core/manifest.mjs';
import { anchorManifest, verifyAnchor } from '../../src/core/rekor.mjs';

const enabled = process.env.POD_LIVE_REKOR === '1';
const rekorUrl = process.env.POD_REKOR_URL || 'https://rekor.sigstage.dev';

test(
  'live: anchor a receipt to Rekor and verify SET/checkpoint/inclusion online',
  {
    skip: enabled ? false : 'set POD_LIVE_REKOR=1 (writes a public transparency-log entry)',
    timeout: 120_000,
  },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'pod-live-rekor-'));
    try {
      await initProject(root, { title: 'live Rekor integration test', agentName: 'pod-live-test' });
      await writeFile(path.join(root, 'artifact.txt'), `live anchoring ${Date.now()}\n`, 'utf8');
      const sealed = await sealProject(root, { artifacts: ['artifact.txt'] });
      const anchored = await anchorManifest({
        root,
        manifestPath: sealed.manifestPath,
        manifest: sealed.manifest,
        url: rekorUrl,
      });
      assert.ok(anchored.anchor.rekor.uuid, 'Rekor returned an entry UUID');
      const verification = await verifyAnchor({
        manifest: sealed.manifest,
        manifestPath: sealed.manifestPath,
        anchor: anchored.anchor,
        online: true,
      });
      assert.equal(verification.ok, true, JSON.stringify(verification.checks, null, 2));
      process.stdout.write(`live Rekor entry: ${anchored.anchor.rekor.uuid} (${rekorUrl})\n`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
