#!/usr/bin/env node
/**
 * Replace release placeholders with the real GitHub owner/repo/contact and add
 * the npm repository metadata. Run once when the repository URL is known, then
 * `npm run release:check` must pass before a release tag can be published.
 *
 * Usage:
 *   node scripts/prepare-release.mjs --owner <org-or-user> [--repo pod-lite]
 *     [--contact <url-or-email>] [--codeowner @owner] [--dry-run]
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const TEXT_EXTENSIONS = new Set(['.md', '.json', '.yml', '.yaml', '.txt', '.mjs', '.js', '.html', '.svg', '.sh']);
// Files that legitimately contain placeholder tokens (this tool and the checker).
const EXCLUDED = new Set([
  'scripts/prepare-release.mjs',
  'scripts/check-release.mjs',
  // Documentation that intentionally describes placeholders.
  'docs/RELEASE.md',
  'CHANGELOG.md',
]);
// Extensionless files that still contain owner/role placeholders.
const EXTRA_FILES = ['.github/CODEOWNERS'];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    if (key === 'dry-run') { args.dryRun = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} needs a value`);
    args[key] = value;
    i += 1;
  }
  return args;
}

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

const args = parseArgs(process.argv.slice(2));
if (!args.owner || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(args.owner)) {
  console.error('usage: node scripts/prepare-release.mjs --owner <github-org-or-user> [--repo pod-lite] [--contact <url-or-email>] [--codeowner @owner] [--dry-run]');
  process.exit(2);
}
const owner = args.owner;
const repo = args.repo || 'pod-lite';
const codeowner = args.codeowner || `@${owner}`;
const contact = args.contact;
const repoUrl = `https://github.com/${owner}/${repo}`;

const replacements = [
  [`https://github.com/<owner>/pod-lite.git`, `${repoUrl}.git`],
  [`https://github.com/<owner>/pod-lite`, repoUrl],
  ['@your-org/maintainers', codeowner],
  ...(contact ? [['<conduct-reporting-contact>', contact]] : []),
  ['<owner>', owner],
];

const changed = [];
for (const file of await walk(root)) {
  let text = await readFile(file, 'utf8');
  const before = text;
  for (const [from, to] of replacements) text = text.split(from).join(to);
  if (text !== before) {
    changed.push(path.relative(root, file).split(path.sep).join('/'));
    if (!args.dryRun) await writeFile(file, text, 'utf8');
  }
}

// Package metadata is JSON, so update it structurally instead of by string search.
const packagePath = path.join(root, 'package.json');
const pkg = JSON.parse(await readFile(packagePath, 'utf8'));
const nextPackage = {
  ...pkg,
  repository: { type: 'git', url: `git+${repoUrl}.git` },
  homepage: `${repoUrl}#readme`,
  bugs: { url: `${repoUrl}/issues` },
};
if (JSON.stringify(pkg) !== JSON.stringify(nextPackage)) {
  changed.push('package.json');
  if (!args.dryRun) await writeFile(packagePath, `${JSON.stringify(nextPackage, null, 2)}\n`, 'utf8');
}

process.stdout.write(`${args.dryRun ? 'would update' : 'updated'} ${changed.length} file(s):\n`);
for (const file of changed) process.stdout.write(`  ${file}\n`);
if (!contact) {
  process.stdout.write('\nwarning: --contact was not provided; CODE_OF_CONDUCT.md still has <conduct-reporting-contact>.\n');
}
if (!args.dryRun) {
  process.stdout.write('\nNext: npm run release:check\n');
}
