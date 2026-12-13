#!/usr/bin/env node
/**
 * Release readiness check: no unresolved owner/contact placeholders and complete
 * package repository metadata. Run locally before tagging and in the release
 * workflow before a GitHub Release is created.
 *
 * Usage: node scripts/check-release.mjs [--json]
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const TEXT_EXTENSIONS = new Set(['.md', '.json', '.yml', '.yaml', '.txt', '.mjs', '.js', '.html', '.svg', '.sh']);
const EXCLUDED = new Set([
  'scripts/prepare-release.mjs',
  'scripts/check-release.mjs',
  // Documentation that intentionally describes placeholders.
  'docs/RELEASE.md',
  'CHANGELOG.md',
]);
const EXTRA_FILES = ['.github/CODEOWNERS'];
const PLACEHOLDERS = ['<owner>', '@your-org', '<conduct-reporting-contact>'];

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relative = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      await walk(full, out);
    } else if (TEXT_EXTENSIONS.has(path.extname(entry.name)) && !EXCLUDED.has(relative)) {
      out.push(full);
    } else if (EXTRA_FILES.includes(relative)) {
      out.push(full);
    }
  }
  return out;
}

const issues = [];
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

for (const [field, check] of [
  ['repository', (value) => value && typeof value === 'object' && typeof value.url === 'string'],
  ['homepage', (value) => typeof value === 'string' && value.startsWith('https://')],
  ['bugs', (value) => value && typeof value === 'object' && typeof value.url === 'string'],
]) {
  if (!check(pkg[field])) issues.push(`package.json: missing or invalid "${field}"`);
}

for (const file of await walk(root)) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  if (relative === 'package.json') continue;
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    continue;
  }
  for (const token of PLACEHOLDERS) {
    if (text.includes(token)) issues.push(`${relative}: unresolved placeholder ${token}`);
  }
}

const result = { ok: issues.length === 0, issues, package: { name: pkg.name, version: pkg.version } };
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} else if (result.ok) {
  process.stdout.write(`release check passed for ${pkg.name}@${pkg.version}\n`);
} else {
  process.stdout.write('release check failed:\n');
  for (const issue of issues) process.stdout.write(`  - ${issue}\n`);
  process.stdout.write('\nRun: npm run release:prepare -- --owner <github-org-or-user> --contact <url-or-email>\n');
}
process.exitCode = result.ok ? 0 : 1;
