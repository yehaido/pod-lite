#!/usr/bin/env node
/**
 * Zero-dependency syntax and JSON checks for CI.
 *
 * Uses `node --check` per file with inherited stdio (no pipes), so it also
 * works inside file-sandboxed environments where child pipes are denied.
 */
import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const JS_DIRS = ['src', 'test', 'scripts', 'plugin'];
const JSON_FILES = [
  'package.json',
  'plugin/package.json',
  'plugin/locale/en.json',
  'plugin/locale/zh.json',
  'schema/manifest.schema.json',
  'examples/demo/manifest.json',
];

const failures = [];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      out.push(...await walk(full));
    } else if (entry.isFile() && (entry.name.endsWith('.mjs') || entry.name.endsWith('.js'))) {
      out.push(full);
    }
  }
  return out;
}

for (const dir of JS_DIRS) {
  const absolute = path.join(root, dir);
  let files = [];
  try {
    files = await walk(absolute);
  } catch (error) {
    if (error && error.code === 'ENOENT') continue;
    throw error;
  }
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], { stdio: 'ignore' });
    if (result.status !== 0) failures.push(`syntax: ${path.relative(root, file)}`);
  }
}

for (const file of JSON_FILES) {
  const absolute = path.join(root, file);
  try {
    JSON.parse(await readFile(absolute, 'utf8'));
  } catch (error) {
    failures.push(`json: ${file} (${error.message})`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('pod-lite: syntax and JSON checks passed\n');
}
