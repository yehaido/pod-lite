/**
 * Live DSH capture-log test. Off by default: requires a real
 * `.pod/events.jsonl` produced by the DSH plugin.
 *
 *   POD_LIVE_EVENTS_FILE=/path/to/.pod/events.jsonl npm run test:live
 *
 * The validator itself is the same one used in release receipts; this test
 * keeps its contract checked against real plugin output without committing
 * potentially sensitive evidence to the repository.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const eventsFile = process.env.POD_LIVE_EVENTS_FILE;
const validator = path.join(repoRoot, 'scripts', 'verify-live-capture.mjs');

test(
  'live: real DSH capture log satisfies the evidence contract',
  {
    skip: eventsFile ? false : 'set POD_LIVE_EVENTS_FILE=/path/to/.pod/events.jsonl',
    timeout: 60_000,
  },
  () => {
    const result = spawnSync(process.execPath, [validator, eventsFile], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    assert.equal(result.status, 0, 'verify-live-capture.mjs rejected the live evidence log');
  },
);
