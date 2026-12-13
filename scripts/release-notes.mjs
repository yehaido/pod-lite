#!/usr/bin/env node
/**
 * Extract a release section from CHANGELOG.md for `gh release create
 * --notes-file`. Falls back to the caller's --generate-notes path by exiting
 * non-zero when the version section is missing.
 *
 * Usage: node scripts/release-notes.mjs [--version <x.y.z>]
 *        (defaults to package.json version)
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
let version = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--version') {
    version = args[i + 1];
    i += 1;
  } else {
    console.error(`unknown argument: ${args[i]}`);
    process.exit(2);
  }
}

if (!version) {
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  version = pkg.version;
}
if (!/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(version)) {
  console.error(`invalid version: ${version}`);
  process.exit(2);
}

const changelog = await readFile(path.join(root, 'CHANGELOG.md'), 'utf8');
const lines = changelog.split(/\r?\n/);
const heading = new RegExp(`^##\\s+\\[?${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]?(?:\\s+-\\s+.*)?$`);
const start = lines.findIndex((line) => heading.test(line.trim()));
if (start === -1) {
  console.error(`no CHANGELOG section found for ${version}`);
  process.exit(1);
}
let end = lines.length;
for (let i = start + 1; i < lines.length; i += 1) {
  if (/^##\s+\[?/.test(lines[i])) {
    end = i;
    break;
  }
}
const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) {
  console.error(`CHANGELOG section for ${version} is empty`);
  process.exit(1);
}
process.stdout.write(`${body}\n`);
