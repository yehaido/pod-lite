#!/usr/bin/env node
/**
 * Reject CRLF in tracked text files. PoD receipts hash working-tree bytes; Git
 * normalizes line endings on checkout, so a CRLF working tree can make a
 * receipt pass locally and fail in CI. Keep the repository LF-only.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const TEXT_EXTENSIONS = new Set([
  '.md', '.json', '.yml', '.yaml', '.js', '.mjs', '.cjs', '.html', '.css',
  '.svg', '.txt', '.sh', '.ps1', '.xml', '.toml', '.ini', '.gitignore',
  '.gitattributes', '.editorconfig', '.nvmrc', '.codeowners',
]);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.pod', 'release-assets']);

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(path.join(dir, entry.name), out);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext) || ['CODEOWNERS'].includes(entry.name)) {
        out.push(path.join(dir, entry.name));
      }
    }
  }
  return out;
}

const bad = [];
for (const file of await walk(root)) {
  const data = await readFile(file);
  if (data.includes(Buffer.from('\r\n'))) bad.push(path.relative(root, file));
}
if (bad.length > 0) {
  process.stderr.write('CRLF found in tracked text files:\n');
  for (const file of bad) process.stderr.write(`  ${file}\n`);
  process.stderr.write('Convert them to LF before sealing a receipt.\n');
  process.exitCode = 1;
} else {
  process.stdout.write('pod-lite: line endings are LF\n');
}
