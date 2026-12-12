import { spawnSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { sha256File, sha256Text } from './hash.mjs';

/** Directories that never belong in a delivery receipt. */
export const IGNORED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  '.pod',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
]);

const GLOB_CHARS = /[*?[\]]/;

export function runGit(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/**
 * Workspace snapshot used by the manifest. Git is optional: without a
 * repository the receipt falls back to artifact hashes (status "added").
 */
export async function inspectWorkspace(root) {
  const resolvedRoot = path.resolve(root);
  const top = runGit(resolvedRoot, ['rev-parse', '--show-toplevel']);
  const isRepoAtRoot = top.ok && samePath(top.stdout.trim(), resolvedRoot);

  if (!isRepoAtRoot) {
    return {
      resolvedRoot,
      workspace: { root: '.', gitRepo: false, baseCommit: null, branch: null, dirty: false },
      diff: { patchSha256: sha256Text(''), files: [] },
    };
  }

  const baseCommit = runGit(resolvedRoot, ['rev-parse', 'HEAD']).stdout.trim() || null;
  const branch = runGit(resolvedRoot, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim() || null;
  const statusOut = runGit(resolvedRoot, ['status', '--porcelain=v1']).stdout;
  const numstatOut = runGit(resolvedRoot, ['diff', '--numstat', 'HEAD']).stdout;
  const diffText = runGit(resolvedRoot, ['diff', 'HEAD']).stdout;

  const numstat = new Map();
  for (const line of numstatOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [adds, dels, ...rest] = line.split('\t');
    const filePath = rest.join('\t');
    if (!filePath) continue;
    numstat.set(filePath, {
      additions: adds === '-' ? 0 : Number(adds) || 0,
      deletions: dels === '-' ? 0 : Number(dels) || 0,
    });
  }

  const files = [];
  for (const line of statusOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2);
    const raw = line.slice(3);
    const renamed = raw.includes(' -> ') ? raw.split(' -> ').pop() : raw;
    const filePath = renamed.replace(/^"|"$/g, '');
    const status = statusFromCode(code);
    const absolute = path.join(resolvedRoot, filePath);
    let sha256 = null;
    try {
      const info = await stat(absolute);
      if (info.isFile()) sha256 = await sha256File(absolute);
    } catch {
      // Deleted file: no content hash.
    }
    const stats = numstat.get(filePath) ?? { additions: 0, deletions: 0 };
    files.push({
      path: toPosix(filePath),
      status,
      additions: stats.additions,
      deletions: stats.deletions,
      sha256,
    });
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const patchSha256 = sha256Text(
    `${diffText}\n${files.map((file) => `${file.path}:${file.status}:${file.sha256 ?? '-'}`).join('\n')}`,
  );

  return {
    resolvedRoot,
    workspace: {
      root: '.',
      gitRepo: true,
      baseCommit,
      branch,
      dirty: files.length > 0,
    },
    diff: { patchSha256, files },
  };
}

function statusFromCode(code) {
  if (code.includes('??')) return 'added';
  if (code.includes('R')) return 'renamed';
  if (code.includes('D')) return 'deleted';
  if (code.includes('A')) return 'added';
  return 'modified';
}

function samePath(a, b) {
  const normalize = (value) => path.resolve(value).replace(/\\/g, '/').toLowerCase();
  return normalize(a) === normalize(b);
}

export function toPosix(filePath) {
  return filePath.split(path.sep).join('/');
}

/**
 * Collect artifacts from an explicit list of files, directories or globs.
 * Throws when an explicitly named path does not exist; globs may match zero
 * files. `.pod/keys` is never allowed to become evidence.
 */
export async function collectArtifacts(root, targets = []) {
  const resolvedRoot = path.resolve(root);
  const found = new Map();

  for (const target of targets) {
    if (!target) continue;
    const absolute = path.resolve(resolvedRoot, target);
    if (isKeyPath(absolute, resolvedRoot)) {
      throw new Error(`pod: refusing to attach key material as an artifact: ${target}`);
    }
    let info;
    try {
      info = await stat(absolute);
    } catch {
      info = null;
    }
    if (info?.isFile()) {
      await addArtifact(found, resolvedRoot, absolute);
      continue;
    }
    if (info?.isDirectory()) {
      for (const file of await walkFiles(absolute)) await addArtifact(found, resolvedRoot, file);
      continue;
    }
    if (GLOB_CHARS.test(target)) {
      const pattern = globToRegExp(toPosix(target));
      for (const file of await walkFiles(resolvedRoot)) {
        const relative = toPosix(path.relative(resolvedRoot, file));
        if (isKeyPath(file, resolvedRoot)) continue;
        if (pattern.test(relative)) await addArtifact(found, resolvedRoot, file);
      }
      continue;
    }
    throw new Error(`pod: artifact not found: ${target}`);
  }

  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}

async function addArtifact(found, root, absolute) {
  const relative = toPosix(path.relative(root, absolute));
  if (!relative || relative.startsWith('..')) return;
  if (found.has(relative)) return;
  const info = await stat(absolute);
  found.set(relative, {
    path: relative,
    absolute,
    bytes: info.size,
    sha256: await sha256File(absolute),
    kind: guessKind(relative),
  });
}

function guessKind(relative) {
  if (/\.(md|html?|pdf)$/i.test(relative)) return 'report';
  return 'file';
}

function isKeyPath(absolute, root) {
  const relative = toPosix(path.relative(root, absolute));
  return relative.startsWith('.pod/keys/') || relative === '.pod/keys';
}

async function walkFiles(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      await walkFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

export function globToRegExp(glob) {
  let out = '^';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i += 1;
        if (glob[i + 1] === '/') i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else if ('\\^$+.|()[]{}'.includes(char)) {
      out += `\\${char}`;
    } else {
      out += char;
    }
  }
  return new RegExp(`${out}$`);
}
