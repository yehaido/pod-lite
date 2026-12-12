import { readFileSync } from 'node:fs';
const lines = readFileSync('.pod/events.jsonl', 'utf8').split(/\r?\n/).filter(Boolean);
for (const n of [111, 146]) {
  const record = JSON.parse(lines[n - 1]);
  let parsed = true;
  try { JSON.parse(record.argsPreview); } catch { parsed = false; }
  console.log(n, record.kind, 'previewBytes=', Buffer.byteLength(record.argsPreview, 'utf8'), 'jsonParses=', parsed, 'shaMatch=', record.argsSha256 === (await import('node:crypto')).createHash('sha256').update(record.argsPreview).digest('hex'));
}
