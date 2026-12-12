import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Append-only evidence log shared by the CLI and the DSH capture plugin.
 *
 * One JSON object per line. Records are intentionally small and hash-first:
 * raw stdout/stderr and tool payloads are hashed, only a bounded preview is
 * stored. `v` is the record format version and must stay 1 for the v0.1
 * manifest format.
 */

export const EVENT_VERSION = 1;

export function podDir(root) {
  return path.join(path.resolve(root), '.pod');
}

export function eventsPath(root) {
  return path.join(podDir(root), 'events.jsonl');
}

export async function appendEvent(root, record) {
  const file = eventsPath(root);
  await mkdir(path.dirname(file), { recursive: true });
  const stored = {
    v: EVENT_VERSION,
    ts: typeof record.ts === 'number' ? record.ts : Date.now(),
    ...record,
  };
  await appendFile(file, `${JSON.stringify(stored)}\n`, 'utf8');
  return stored;
}

export async function readEvents(rootOrFile) {
  const file = path.extname(rootOrFile) === '.jsonl' ? path.resolve(rootOrFile) : eventsPath(rootOrFile);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && typeof parsed.kind === 'string') events.push(parsed);
    } catch {
      // A corrupt line cannot invalidate the rest of the evidence log.
    }
  }
  return events;
}

export function summarizeEvents(events) {
  const counts = {};
  let firstTs = null;
  let lastTs = null;
  let tokensIn = 0;
  let tokensOut = 0;
  let usageSeen = false;
  for (const event of events) {
    counts[event.kind] = (counts[event.kind] ?? 0) + 1;
    if (typeof event.ts === 'number') {
      if (firstTs === null || event.ts < firstTs) firstTs = event.ts;
      if (lastTs === null || event.ts > lastTs) lastTs = event.ts;
    }
    if (event.kind === 'usage') {
      usageSeen = true;
      tokensIn += Number(event.inputTokens) || 0;
      tokensOut += Number(event.outputTokens) || 0;
    }
  }
  return {
    counts,
    total: events.length,
    firstTs,
    lastTs,
    wallClockMs: firstTs !== null && lastTs !== null ? Math.max(0, lastTs - firstTs) : 0,
    tokensIn: usageSeen ? tokensIn : null,
    tokensOut: usageSeen ? tokensOut : null,
  };
}
