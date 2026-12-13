#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PodError,
  appendApproval,
  appendCheck,
  appendCommandEvent,
  appendNote,
  deriveRootFromManifest,
  explainManifest,
  initProject,
  loadManifest,
  readConfig,
  resolveManifestPath,
  sealProject,
  statePaths,
  verifyManifest,
} from './core/manifest.mjs';
import { readEvents, summarizeEvents } from './core/events.mjs';
import { sha256Hex, truncateUtf8 } from './core/hash.mjs';
import { generateKeyPair } from './core/keys.mjs';
import { renderReviewHtml } from './render.mjs';
import {
  REKOR_URLS,
  anchorManifest,
  defaultRekorUrl,
  loadAnchor,
  verifyAnchor,
} from './core/rekor.mjs';
import {
  createApproval,
  keygenApprover,
  loadApprovalChain,
  verifyApprovalChain,
} from './core/approvals.mjs';
import {
  loadTrust,
  pinAnchorLog,
  pinRekorLog,
  verifyPinnedLog,
} from './core/trust.mjs';
import {
  bootstrapRoot,
  fingerprintFile,
  keyIdOfPublicKey,
  resolveLogPin,
  signMetadata,
  summarizeTrust,
  updateTrust,
  verifyRegistryFiles,
} from './core/trustroot.mjs';
import {
  keygenWitness,
  loadWitnessRecord,
  signWitness,
  verifyWitnesses,
} from './core/witness.mjs';

const BOOLEAN_FLAGS = new Set([
  'json',
  'force',
  'replay',
  'strict',
  'replayable',
  'help',
  'quiet',
  'propagate',
  'online',
  'dry-run',
  'staging',
  'require-anchor',
  'require-approvals',
  'require-pinned-log',
  'require-witness',
  'require-trust-root',
  'require-production-log',
  'offline',
  'verbose',
  'pin',
  'from-anchor',
]);
const REPEATABLE_FLAGS = new Set(['artifact', 'require-role']);
const ROLE_NAMES_FOR_CLI = ['root', 'targets', 'snapshot', 'timestamp'];

const HELP = `pod-lite — Proof of Delivery receipts for Agent work

Usage:
  pod-lite init [--title <title>] [--agent <name>] [--model <model>] [--force]
  pod-lite record [--replayable] -- <command...>
  pod-lite check --name <name> [--detail <text>] -- <command...>
  pod-lite note (--kind approval --action <text> --by <who> | --text <note>)
  pod-lite seal [--artifact <path>]... [--title <title>] [--note <text>] [--out <file>]
  pod-lite verify [latest|<manifest.json>] [--replay] [--strict] [--json] [--dir <root>]
      [--require-trust-root] [--require-production-log] [--trust-dir <dir>] [--trust-fingerprint <sha256:...>]
  pod-lite render [latest|<manifest.json>] [--out <file>] [--dir <root>] [--lang en|zh]
  pod-lite anchor [latest|<manifest.json>] [--url <rekor-url>] [--staging|--environment staging|production] [--dry-run] [--json]
  pod-lite anchor-verify [latest|<manifest.json>] [--online] [--json]
  pod-lite keygen --name <approver> [--role reviewer|maintainer|...] [--force]
  pod-lite approve [latest|<manifest.json>] --by <approver> --action <text> [--scope merge] [--note <text>]
  pod-lite approvals [latest|<manifest.json>] [--json]
  pod-lite trust pin [--url <rekor-url> | --from-anchor [latest|<manifest>]]
  pod-lite trust show [--json]
  pod-lite trust fingerprint <root.json>
  pod-lite trust bootstrap --root <root.json> --fingerprint <sha256:...>
  pod-lite trust update [--trust-dir trust] [--fingerprint <sha256:...>] [--offline] [--json]
  pod-lite trust info [--trust-dir trust] [--json]
  pod-lite trust keygen --role <root|targets|snapshot|timestamp> --out <key.pem>
  pod-lite trust sign --type <root|targets|snapshot|timestamp> --file <json> --key <key.pem> [--out <json>]
  pod-lite witness keygen --name <witness> [--role witness]
  pod-lite witness sign [latest|<manifest>] --by <witness>
  pod-lite witness verify [latest|<manifest>] [--threshold <n>] [--json]
  pod-lite status [--json]
  pod-lite demo [--out <dir>]
  pod-lite schema [--json]
  pod help

Global options:
  --dir <root>     Workspace root (default: current directory)
  --json           Machine-readable output where supported

Exit codes:
  0 success · 1 verification or command failure · 2 usage error
`;

export async function main(argv = process.argv.slice(2)) {
  const command = argv[0];
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === 'schema') return commandSchema(argv.slice(1));
  if (command === 'demo') return commandDemo(argv.slice(1));

  const { flags, positional } = parseOptions(argv.slice(1));
  const root = path.resolve(flags.dir ?? process.cwd());

  switch (command) {
    case 'init':
      return commandInit(root, flags);
    case 'record':
      return commandRecord(root, flags, argv.slice(1));
    case 'check':
      return commandCheck(root, flags, argv.slice(1));
    case 'note':
      return commandNote(root, flags);
    case 'seal':
      return commandSeal(root, flags);
    case 'anchor':
      return commandAnchor(root, flags, positional);
    case 'anchor-verify':
      return commandAnchorVerify(root, flags, positional);
    case 'keygen':
      return commandKeygen(root, flags);
    case 'approve':
      return commandApprove(root, flags, positional);
    case 'approvals':
      return commandApprovals(root, flags, positional);
    case 'trust':
      return commandTrust(root, flags, positional);
    case 'witness':
      return commandWitness(root, flags, positional);
    case 'verify':
      return commandVerify(root, flags, positional);
    case 'render':
      return commandRender(root, flags, positional);
    case 'status':
      return commandStatus(root, flags);
    default:
      process.stderr.write(`pod-lite: unknown command "${command}"\n\n${HELP}`);
      return 2;
  }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function commandInit(root, flags) {
  const { config, paths } = await initProject(root, {
    title: flags.title,
    source: flags.source,
    taskId: flags['task-id'],
    agentName: flags.agent,
    agentVersion: flags['agent-version'],
    harness: flags.harness,
    model: flags.model,
    approvalThreshold: flags.threshold === undefined ? undefined : Number(flags.threshold),
    approvalRoles: flags.roles === undefined ? undefined : String(flags.roles).split(',').map((role) => role.trim()).filter(Boolean),
    approvalRequireRoles: flags['require-role'] ?? [],
    artifacts: flags.artifact ?? [],
    force: Boolean(flags.force),
  });
  if (flags.json) {
    printJson({ root, configPath: paths.config, keyFingerprint: config.keyFingerprint });
    return 0;
  }
  process.stdout.write(`pod-lite: initialised ${root}\n`);
  process.stdout.write(`  config      ${paths.config}\n`);
  process.stdout.write(`  private key ${paths.key}  (never share; keep out of git)\n`);
  process.stdout.write(`  signer      ${config.keyFingerprint}\n`);
  process.stdout.write(`\nNext: pod-lite record -- <command>   |   pod-lite seal --artifact <path>\n`);
  return 0;
}

async function commandRecord(root, flags, tokens) {
  await readConfig(root);
  const argv = splitCommand(tokens);
  const recorded = await runRecordedCommand(root, argv, { replayable: Boolean(flags.replayable) });
  if (!flags.quiet) {
    process.stdout.write(`pod-lite: recorded command (exit ${recorded.exitCode}, ${formatMs(recorded.durationMs)}) · ${recorded.id}\n`);
  }
  return flags.propagate ? Number(recorded.exitCode ?? 1) : 0;
}

async function commandCheck(root, flags, tokens) {
  await readConfig(root);
  const argv = splitCommand(tokens);
  const name = flags.name;
  if (!name) throw new PodError('pod-lite check: --name <name> is required', 'EUSAGE');
  const recorded = await runRecordedCommand(root, argv, { replayable: Boolean(flags.replayable) });
  const status = recorded.exitCode === 0 ? 'pass' : 'fail';
  await appendCheck(root, {
    name,
    status,
    detail: flags.detail ?? `exit ${recorded.exitCode ?? 'null'} · ${formatMs(recorded.durationMs)}`,
    evidenceSha256: recorded.stdoutSha256,
  });
  process.stdout.write(`pod-lite: check "${name}" ${status} (exit ${recorded.exitCode})\n`);
  return recorded.exitCode === 0 ? 0 : 1;
}

async function commandNote(root, flags) {
  await readConfig(root);
  const kind = flags.kind ?? 'note';
  if (kind === 'approval') {
    const action = flags.action ?? flags.text;
    if (!action) throw new PodError('pod-lite note: --action <text> is required for approvals', 'EUSAGE');
    const event = await appendApproval(root, {
      action,
      approvedBy: flags.by ?? 'user',
      scope: flags.scope ?? 'task',
      note: flags.note ?? flags.text ?? '',
    });
    process.stdout.write(`pod-lite: approval recorded (${event.id}) by ${event.approvedBy}\n`);
    return 0;
  }
  const text = flags.text ?? flags.note;
  if (!text) throw new PodError('pod-lite note: --text <note> is required', 'EUSAGE');
  await appendNote(root, text);
  process.stdout.write('pod-lite: note recorded\n');
  return 0;
}

async function commandSeal(root, flags) {
  const result = await sealProject(root, {
    artifacts: flags.artifact ?? [],
    title: flags.title,
    source: flags.source,
    agentName: flags.agent,
    model: flags.model,
    harness: flags.harness,
    sessionId: flags['session-id'],
    usd: flags.usd === undefined ? undefined : Number(flags.usd),
    note: flags.note,
    out: flags.out,
  });
  if (flags.json) {
    printJson({ ...explainManifest(result.manifest), manifestPath: result.manifestPath });
    return 0;
  }
  const manifest = result.manifest;
  process.stdout.write(`pod-lite: sealed ${manifest.id}\n`);
  process.stdout.write(`  manifest  ${result.manifestPath}\n`);
  process.stdout.write(`  title     ${manifest.task.title}\n`);
  process.stdout.write(`  commands  ${manifest.commands.length}   artifacts ${manifest.artifacts.length}   checks ${manifest.checks.length}   approvals ${manifest.approvals.length}\n`);
  process.stdout.write(`  signer    ${manifest.signer.signature.slice(0, 16)}…\n`);
  process.stdout.write(`\nNext: pod-lite verify latest  |  pod-lite render latest\n`);
  return 0;
}

async function commandVerify(root, flags, positional) {
  const reference = positional[0] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  const verifyRoot = flags.dir ? path.resolve(flags.dir) : deriveRootFromManifest(manifestPath);
  const verification = await verifyManifest(manifest, {
    root: verifyRoot,
    replay: Boolean(flags.replay),
    strict: Boolean(flags.strict),
  });
  await applySidecarChecks(verification, { verifyRoot, manifestPath, manifest, flags });
  if (flags.json) {
    printJson({
      id: manifest.id,
      ok: verification.ok,
      checks: verification.checks,
      fingerprint: verification.fingerprint,
      approval: verification.approval,
      anchor: verification.anchor,
      pin: verification.pin,
      trust: verification.trust,
      trustPin: verification.trustPin,
      witness: verification.witness,
    });
    return verification.ok ? 0 : 1;
  }
  process.stdout.write(`pod-lite: verifying ${manifest.id}\n`);
  for (const check of verification.checks) {
    if (check.ok && !flags.verbose) continue;
    const mark = check.ok ? 'ok  ' : 'FAIL';
    process.stdout.write(`  ${mark} ${check.name}${check.detail ? ` — ${check.detail}` : ''}\n`);
  }
  const failed = verification.checks.filter((check) => !check.ok);
  process.stdout.write(
    verification.ok
      ? `pod-lite: verified — signature, id and ${verification.artifacts.length} artifact hash(es) match\n`
      : `pod-lite: INVALID — ${failed.length} check(s) failed\n`,
  );
  if (flags.replay) {
    process.stdout.write(`  replay: ${verification.replayed.filter((entry) => entry.ok).length}/${verification.replayed.length} commands matched\n`);
  }
  if (verification.approval) {
    const summary = verification.approval.summary;
    process.stdout.write(`  approvals: ${summary.distinctApprovers}/${summary.policy.threshold} distinct · ${summary.roles.join(', ') || 'no roles'}\n`);
  }
  if (verification.anchor) {
    const anchor = verification.anchor.anchor;
    process.stdout.write(`  rekor: ${anchor.uuid.slice(0, 16)}… @ ${anchor.url} · logIndex ${anchor.logIndex}\n`);
  }
  if (verification.pin) {
    process.stdout.write(`  pinned log: ${verification.pin.ok ? 'matches' : 'MISMATCH'} (${verification.pin.pin?.logID?.slice(0, 16) ?? '?'}…)\n`);
  }
  if (verification.trust) {
    const summary = verification.trust.summary;
    process.stdout.write(`  trust root: v${summary?.rootVersion ?? '?'} · targets v${summary?.targetsVersion ?? '?'} · log ${verification.trustPin?.pin?.environment ?? '?'}/${verification.trustPin?.pin?.status ?? '?'}\n`);
  }
  if (verification.witness) {
    const summary = verification.witness.summary;
    process.stdout.write(`  witnesses: ${summary.distinctWitnesses}/${summary.threshold} distinct ${summary.witnesses.join(', ')}\n`);
  }
  return verification.ok ? 0 : 1;
}

async function commandRender(root, flags, positional) {
  const reference = positional[0] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  const verifyRoot = flags.dir ? path.resolve(flags.dir) : deriveRootFromManifest(manifestPath);
  const verification = await verifyManifest(manifest, { root: verifyRoot });
  await applySidecarChecks(verification, { verifyRoot, manifestPath, manifest, flags: {} });
  const outputPath = flags.out
    ? path.resolve(root, flags.out)
    : path.join(root, '.pod', `review-${manifest.id.slice(4, 16)}.html`);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, renderReviewHtml(manifest, verification, {
    approval: verification.approval,
    approvalChain: verification.approvalChain,
    anchor: verification.anchor,
    pin: verification.pin,
    witness: verification.witness,
    witnessRecord: verification.witnessRecord,
    lang: flags.lang === 'zh' ? 'zh' : 'en',
  }), 'utf8');
  process.stdout.write(`pod-lite: rendered ${outputPath}\n`);
  process.stdout.write(`  status: ${verification.ok ? 'verified' : 'INVALID'}\n`);
  return 0;
}

async function applySidecarChecks(verification, { verifyRoot, manifestPath, manifest, flags }) {
  const approvalChain = await loadApprovalChain(verifyRoot, manifest.id);
  if (approvalChain) {
    const approval = await verifyApprovalChain({ root: verifyRoot, manifestPath, manifest, chain: approvalChain });
    verification.checks.push(...approval.checks);
    verification.ok = verification.ok && approval.ok;
    verification.approval = approval;
    verification.approvalChain = approvalChain;
  } else {
    const ok = !flags['require-approvals'];
    verification.checks.push({
      name: 'approvals:presence',
      ok,
      detail: ok ? 'no approval chain (optional)' : 'no approval chain and --require-approvals was set',
    });
    if (!ok) verification.ok = false;
  }

  const anchor = await loadAnchor(verifyRoot, manifest.id);
  if (anchor) {
    const anchorResult = await verifyAnchor({ manifest, manifestPath, anchor, online: Boolean(flags.online) });
    verification.checks.push(...anchorResult.checks);
    verification.ok = verification.ok && anchorResult.ok;
    verification.anchor = anchorResult;
    const trust = await loadTrust(verifyRoot);
    const normalizedUrl = String(anchor.rekorUrl ?? '').replace(/\/+$/, '');
    const pins = (trust.pins ?? []).filter(
      (pin) => String(pin.url ?? '').replace(/\/+$/, '') === normalizedUrl,
    );
    if (pins.length > 0) {
      const pinned = await verifyPinnedLog({ anchor, trust });
      verification.checks.push(...pinned.checks);
      verification.ok = verification.ok && pinned.ok;
      verification.pin = pinned;
    } else if (flags['require-pinned-log']) {
      verification.checks.push({
        name: 'trust:pin',
        ok: false,
        detail: 'no trusted Rekor log pinned and --require-pinned-log was set',
      });
      verification.ok = false;
    } else {
      verification.checks.push({ name: 'trust:pin', ok: true, detail: 'no pinned Rekor log (optional)' });
    }
  } else {
    const ok = !flags['require-anchor'];
    verification.checks.push({
      name: 'anchor:presence',
      ok,
      detail: ok ? 'no Rekor anchor (optional)' : 'no Rekor anchor and --require-anchor was set',
    });
    if (!ok) verification.ok = false;
  }
  if (!anchor && flags['require-pinned-log']) {
    verification.checks.push({ name: 'trust:pin', ok: false, detail: 'no Rekor anchor to pin' });
    verification.ok = false;
  }
  if (flags['require-trust-root'] || flags['require-production-log']) {
    if (!anchor) {
      verification.checks.push({ name: 'trust:root', ok: false, detail: 'no Rekor anchor to verify against trust metadata' });
      verification.ok = false;
    } else {
      try {
        const trust = await updateTrust({
          root: verifyRoot,
          trustDir: flags['trust-dir'] ?? 'trust',
          cacheDir: flags['trust-cache'],
          expectedFingerprint: flags['trust-fingerprint'],
          offline: Boolean(flags.offline),
        });
        verification.checks.push(...trust.checks);
        verification.ok = verification.ok && trust.ok;
        verification.trust = { summary: summarizeTrust(trust), checks: trust.checks };
        if (trust.ok) {
          const trustPin = resolveLogPin(trust, {
            logId: anchor?.rekor?.logID,
            url: anchor?.rekorUrl,
            environment: flags['require-production-log'] ? 'production' : undefined,
            allowRetired: false,
          });
          verification.checks.push(...trustPin.checks);
          verification.ok = verification.ok && trustPin.ok;
          verification.trustPin = trustPin;
          const registries = await verifyRegistryFiles({ root: verifyRoot, bundle: trust });
          verification.checks.push(...registries.checks);
          verification.ok = verification.ok && registries.ok;
        }
      } catch (error) {
        verification.checks.push({
          name: 'trust:root',
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
        });
        verification.ok = false;
      }
    }
  }
  if (anchor) {
    const record = await loadWitnessRecord(verifyRoot, manifest.id);
    const threshold = Number(flags['witness-threshold'] ?? 1);
    if (record) {
      const witness = await verifyWitnesses({ root: verifyRoot, manifest, anchor, record, threshold });
      verification.checks.push(...witness.checks);
      verification.ok = verification.ok && witness.ok;
      verification.witness = witness;
      verification.witnessRecord = record;
    } else if (flags['require-witness']) {
      verification.checks.push({ name: 'witness:presence', ok: false, detail: 'no witness signatures and --require-witness was set' });
      verification.ok = false;
    } else {
      verification.checks.push({ name: 'witness:presence', ok: true, detail: 'no witness signatures (optional)' });
    }
  } else if (flags['require-witness']) {
    verification.checks.push({ name: 'witness:presence', ok: false, detail: 'no Rekor anchor to witness' });
    verification.ok = false;
  }
  return verification;
}

async function commandStatus(root, flags) {
  let config;
  try {
    config = await readConfig(root);
  } catch (error) {
    if (error instanceof PodError) {
      process.stdout.write(`pod-lite: ${root} is not a PoD project. Run "pod-lite init".\n`);
      return 1;
    }
    throw error;
  }
  const events = await readEvents(root);
  const summary = summarizeEvents(events);
  const paths = statePaths(root);
  let latest = null;
  try {
    latest = await loadManifest(paths.latest);
  } catch {
    latest = null;
  }
  if (flags.json) {
    printJson({ root, config, events: summary, latest: latest ? explainManifest(latest) : null });
    return 0;
  }
  process.stdout.write(`pod-lite status — ${root}\n`);
  process.stdout.write(`  task      ${config.task.title} (${config.task.id})\n`);
  process.stdout.write(`  agent     ${config.agent.name} ${config.agent.version} · ${config.agent.harness}/${config.agent.model}\n`);
  process.stdout.write(`  signer    ${config.keyFingerprint}\n`);
  process.stdout.write(`  events    ${summary.total} total · ${formatCounts(summary.counts)}\n`);
  process.stdout.write(`  latest    ${latest ? `${latest.id} · ${latest.task.title}` : 'no sealed manifest yet'}\n`);
  return 0;
}

// ---------------------------------------------------------------------------
// Transparency-log anchoring and multi-signature approvals
// ---------------------------------------------------------------------------

async function commandAnchor(root, flags, positional) {
  const reference = positional[0] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  const environment = flags.environment;
  if (environment && !['staging', 'production'].includes(environment)) {
    throw new PodError('pod-lite anchor: --environment must be staging or production', 'EUSAGE');
  }
  const url = flags.url ?? (environment ? REKOR_URLS[environment] : (flags.staging ? REKOR_URLS.staging : defaultRekorUrl()));
  const result = await anchorManifest({
    root,
    manifestPath,
    manifest,
    url,
    keyPath: flags.key,
    dryRun: Boolean(flags['dry-run']),
  });
  if (flags['dry-run']) {
    if (flags.json) {
      printJson({ manifestId: manifest.id, manifestFileSha256: result.manifestFileSha256, proposal: result.proposal });
    } else {
      process.stdout.write(`${JSON.stringify(result.proposal, null, 2)}\n`);
    }
    return 0;
  }
  const pinned = flags.pin
    ? await pinAnchorLog({ root, anchor: result.anchor, note: flags.note ?? '' })
    : null;
  if (flags.json) {
    printJson({ anchor: result.anchor, anchorPath: result.anchorPath, pin: pinned?.pin ?? null });
    return 0;
  }
  process.stdout.write(`pod-lite: anchored ${manifest.id}\n`);
  process.stdout.write(`  rekor     ${result.anchor.rekorUrl}\n`);
  process.stdout.write(`  uuid      ${result.anchor.rekor.uuid}\n`);
  process.stdout.write(`  logIndex  ${result.anchor.rekor.logIndex}   treeSize ${result.anchor.rekor.inclusionProof?.treeSize ?? '?'}\n`);
  process.stdout.write(`  anchor    ${result.anchorPath}\n`);
  if (pinned) process.stdout.write(`  pin       ${pinned.pin.url} logID ${pinned.pin.logID.slice(0, 16)}…  (${pinned.trustPath})\n`);
  return 0;
}

async function commandAnchorVerify(root, flags, positional) {
  const reference = positional[0] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  let anchor;
  if (flags.file) {
    anchor = JSON.parse(await readFile(path.resolve(root, flags.file), 'utf8'));
  } else {
    anchor = await loadAnchor(root, manifest.id);
  }
  if (!anchor) {
    throw new PodError('no Rekor anchor for this manifest; run "pod-lite anchor" first', 'ENOENT');
  }
  const result = await verifyAnchor({ manifest, manifestPath, anchor, online: Boolean(flags.online) });
  if (flags.json) {
    printJson({ id: manifest.id, ...result });
    return result.ok ? 0 : 1;
  }
  process.stdout.write(`pod-lite: verifying Rekor anchor for ${manifest.id}\n`);
  for (const check of result.checks) {
    const mark = check.ok ? 'ok  ' : 'FAIL';
    process.stdout.write(`  ${mark} ${check.name}${check.detail ? ` — ${check.detail}` : ''}\n`);
  }
  process.stdout.write(result.ok
    ? `pod-lite: anchor verified — ${result.anchor.entryUrl}\n`
    : 'pod-lite: anchor INVALID\n');
  return result.ok ? 0 : 1;
}

async function commandKeygen(root, flags) {
  const name = flags.name;
  if (!name) throw new PodError('pod-lite keygen: --name <approver> is required', 'EUSAGE');
  const result = await keygenApprover({
    root,
    name,
    role: flags.role ?? 'reviewer',
    force: Boolean(flags.force),
  });
  process.stdout.write(`pod-lite: approver "${result.name}" registered as ${result.role}\n`);
  process.stdout.write(`  fingerprint ${result.fingerprint}\n`);
  process.stdout.write(`  private key ${result.keyPath}  (share the public key via .pod/approvers/registry.json, never this file)\n`);
  return 0;
}

async function commandApprove(root, flags, positional) {
  const reference = positional[0] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  const result = await createApproval({
    root,
    manifestPath,
    manifest,
    by: flags.by,
    action: flags.action,
    scope: flags.scope ?? 'merge',
    note: flags.note ?? '',
    keyPath: flags.key,
  });
  const verification = await verifyApprovalChain({ root, manifestPath, manifest, chain: result.chain });
  process.stdout.write(`pod-lite: approval #${result.entry.payload.index + 1} by ${result.entry.payload.by} (${result.entry.payload.role})\n`);
  process.stdout.write(`  chain     ${result.chainPath}\n`);
  process.stdout.write(`  policy    ${verification.summary.distinctApprovers}/${verification.summary.policy.threshold} distinct approvers\n`);
  if (!verification.ok) {
    const failed = verification.checks.filter((check) => !check.ok);
    process.stdout.write(`  status    pending (${failed.map((check) => check.name).join(', ')})\n`);
  } else {
    process.stdout.write('  status    satisfied\n');
  }
  return 0;
}

async function commandApprovals(root, flags, positional) {
  const reference = positional[0] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  const chain = await loadApprovalChain(root, manifest.id);
  if (!chain) {
    process.stdout.write('pod-lite: no approval chain for this manifest\n');
    return 0;
  }
  const verification = await verifyApprovalChain({ root, manifestPath, manifest, chain });
  if (flags.json) {
    printJson({ chain, verification });
    return verification.ok ? 0 : 1;
  }
  process.stdout.write(`pod-lite: approval chain for ${manifest.id}\n`);
  process.stdout.write(`  policy  threshold ${verification.summary.policy.threshold} · roles ${verification.summary.policy.roles.join(', ') || 'any'} · required ${verification.summary.policy.requireRoles.join(', ') || 'none'}\n`);
  for (const [index, entry] of chain.approvals.entries()) {
    const payload = entry.payload;
    process.stdout.write(`  ${index + 1}. ${payload.by} (${payload.role}) · ${payload.action} · ${payload.at.slice(0, 19)}Z\n`);
  }
  process.stdout.write(`  result  ${verification.ok ? 'satisfied' : 'PENDING'} · ${verification.summary.distinctApprovers}/${verification.summary.policy.threshold} distinct\n`);
  return verification.ok ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Independent witnesses (checkpoint co-signatures)
// ---------------------------------------------------------------------------

async function commandWitness(root, flags, positional) {
  const action = positional[0] ?? 'verify';
  if (action === 'keygen') {
    if (!flags.name) throw new PodError('pod-lite witness keygen: --name <witness> is required', 'EUSAGE');
    const result = await keygenWitness({
      root,
      name: flags.name,
      role: flags.role ?? 'witness',
      force: Boolean(flags.force),
    });
    process.stdout.write(`pod-lite: witness "${result.name}" registered as ${result.role}\n`);
    process.stdout.write(`  fingerprint ${result.fingerprint}\n`);
    process.stdout.write(`  private key ${result.keyPath}  (keep it with the witness operator, never in CI)\n`);
    return 0;
  }

  const reference = positional[1] ?? 'latest';
  const manifestPath = resolveManifestPath(root, reference);
  const manifest = await loadManifest(manifestPath);
  const anchor = await loadAnchor(root, manifest.id);

  if (action === 'sign') {
    if (!anchor) throw new PodError('no Rekor anchor for this manifest; run "pod-lite anchor" first', 'ENOENT');
    if (!flags.by) throw new PodError('pod-lite witness sign: --by <witness> is required', 'EUSAGE');
    const result = await signWitness({ root, manifest, anchor, by: flags.by, keyPath: flags.key });
    process.stdout.write(`pod-lite: witness co-signature #${result.record.witnesses.length} by ${flags.by}\n`);
    process.stdout.write(`  checkpoint ${result.record.origin} · size ${result.record.treeSize} · root ${result.record.rootHash.slice(0, 12)}…\n`);
    process.stdout.write(`  file       ${result.witnessPath}\n`);
    return 0;
  }

  if (action === 'verify') {
    if (!anchor) throw new PodError('no Rekor anchor for this manifest', 'ENOENT');
    const record = await loadWitnessRecord(root, manifest.id);
    const threshold = Number(flags.threshold ?? flags['witness-threshold'] ?? 1);
    if (!record) {
      process.stdout.write('pod-lite: no witness signatures for this manifest\n');
      return flags['require-witness'] ? 1 : 0;
    }
    const result = await verifyWitnesses({ root, manifest, anchor, record, threshold });
    if (flags.json) {
      printJson({ id: manifest.id, ...result });
      return result.ok ? 0 : 1;
    }
    process.stdout.write(`pod-lite: witnesses for ${manifest.id}\n`);
    for (const check of result.checks) {
      const mark = check.ok ? 'ok  ' : 'FAIL';
      process.stdout.write(`  ${mark} ${check.name}${check.detail ? ` — ${check.detail}` : ''}\n`);
    }
    process.stdout.write(result.ok
      ? `pod-lite: witnessed — ${result.summary.distinctWitnesses}/${result.summary.threshold} distinct\n`
      : 'pod-lite: witness verification INVALID\n');
    return result.ok ? 0 : 1;
  }

  throw new PodError(`pod-lite witness: unknown action "${action}" (use keygen|sign|verify)`, 'EUSAGE');
}

// ---------------------------------------------------------------------------
// Pinned Rekor trust roots
// ---------------------------------------------------------------------------

async function commandTrust(root, flags, positional) {
  const action = positional[0] ?? 'show';
  if (action === 'fingerprint') {
    const file = positional[1] ?? flags.file;
    if (!file) throw new PodError('pod-lite trust fingerprint: <root.json> is required', 'EUSAGE');
    const fingerprint = await fingerprintFile(path.resolve(root, file));
    if (flags.json) {
      printJson({ file, fingerprint });
    } else {
      process.stdout.write(`${fingerprint}\n`);
    }
    return 0;
  }
  if (action === 'keygen') {
    const role = flags.role;
    const output = flags.out ?? flags.file;
    if (!ROLE_NAMES_FOR_CLI.includes(role)) {
      throw new PodError('pod-lite trust keygen: --role <root|targets|snapshot|timestamp> is required', 'EUSAGE');
    }
    if (!output) throw new PodError('pod-lite trust keygen: --out <key.pem> is required', 'EUSAGE');
    const file = path.resolve(root, output);
    const pair = generateKeyPair();
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, pair.privatePem, { encoding: 'utf8', mode: 0o600 });
    await chmod(file, 0o600).catch(() => {});
    const keyid = keyIdOfPublicKey(pair.publicKeyBase64);
    if (flags.json) {
      printJson({ role, file, keyid, fingerprint: pair.fingerprint, publicKey: pair.publicKeyBase64 });
    } else {
      process.stdout.write(`pod-lite: generated ${role} key\n`);
      process.stdout.write(`  file       ${file}  (keep offline; never commit)\n`);
      process.stdout.write(`  keyid      ${keyid}\n`);
      process.stdout.write(`  publicKey  ${pair.publicKeyBase64}\n`);
    }
    return 0;
  }
  if (action === 'sign') {
    const type = flags.type;
    const file = flags.file;
    const keyFile = flags.key;
    if (!ROLE_NAMES_FOR_CLI.includes(type) || !file || !keyFile) {
      throw new PodError('pod-lite trust sign: --type <root|targets|snapshot|timestamp> --file <json> --key <key.pem> are required', 'EUSAGE');
    }
    const source = path.resolve(root, file);
    const meta = JSON.parse(await readFile(source, 'utf8'));
    if (meta?.signed?._type !== type) {
      throw new PodError(`pod-lite trust sign: metadata type is "${meta?.signed?._type ?? '?'}", expected "${type}"`, 'EUSAGE');
    }
    const privatePem = await readFile(path.resolve(root, keyFile), 'utf8');
    const signed = signMetadata(meta, privatePem);
    const output = flags.out ? path.resolve(root, flags.out) : source;
    await writeFile(output, `${JSON.stringify(signed, null, 2)}\n`, 'utf8');
    if (flags.json) {
      printJson({ type, file: output, signatures: signed.signatures.length });
    } else {
      process.stdout.write(`pod-lite: signed ${type} metadata\n  file ${output}\n  signatures ${signed.signatures.length}\n`);
    }
    return 0;
  }
  if (action === 'bootstrap') {
    if (!flags.root) throw new PodError('pod-lite trust bootstrap: --root <root.json> is required', 'EUSAGE');
    if (!flags.fingerprint) throw new PodError('pod-lite trust bootstrap: --fingerprint <sha256:...> is required', 'EUSAGE');
    const result = await bootstrapRoot({
      root,
      rootFile: flags.root,
      expectedFingerprint: flags.fingerprint,
    });
    if (flags.json) {
      printJson(result);
      return result.ok ? 0 : 1;
    }
    process.stdout.write(`pod-lite: bootstrap ${result.ok ? 'verified' : 'FAILED'}\n`);
    process.stdout.write(`  fingerprint ${result.fingerprint}\n`);
    for (const check of result.checks) {
      const mark = check.ok ? 'ok  ' : 'FAIL';
      process.stdout.write(`  ${mark} ${check.name}${check.detail ? ` — ${check.detail}` : ''}\n`);
    }
    return result.ok ? 0 : 1;
  }
  if (action === 'update' || action === 'info') {
    const result = await updateTrust({
      root,
      trustDir: flags['trust-dir'] ?? 'trust',
      cacheDir: flags['trust-cache'],
      expectedFingerprint: flags.fingerprint,
      offline: action === 'info' ? Boolean(flags.offline) : Boolean(flags.offline),
    });
    if (flags.json) {
      printJson({
        ok: result.ok,
        checks: result.checks,
        summary: summarizeTrust(result),
        cacheDir: result.cacheDir,
      });
      return result.ok ? 0 : 1;
    }
    process.stdout.write(`pod-lite: trust metadata ${result.ok ? 'verified' : 'INVALID'}\n`);
    for (const check of result.checks) {
      if (check.ok && !flags.verbose) continue;
      const mark = check.ok ? 'ok  ' : 'FAIL';
      process.stdout.write(`  ${mark} ${check.name}${check.detail ? ` — ${check.detail}` : ''}\n`);
    }
    const summary = summarizeTrust(result);
    if (summary) {
      process.stdout.write(`  root v${summary.rootVersion} · targets v${summary.targetsVersion} · timestamp v${summary.timestampVersion} (expires ${summary.timestampExpires})\n`);
      for (const log of summary.logs) {
        process.stdout.write(`  log ${log.environment} ${log.status} ${log.logId.slice(0, 16)}… ${log.url}\n`);
      }
    }
    return result.ok ? 0 : 1;
  }
  if (action === 'pin') {
    let result;
    if (flags['from-anchor']) {
      const reference = positional[1] ?? 'latest';
      const manifestPath = resolveManifestPath(root, reference);
      const manifest = await loadManifest(manifestPath);
      const anchor = await loadAnchor(root, manifest.id);
      if (!anchor) {
        throw new PodError('no Rekor anchor for this manifest; run "pod-lite anchor" first', 'ENOENT');
      }
      result = await pinAnchorLog({ root, anchor, note: flags.note ?? '' });
    } else {
      result = await pinRekorLog({
        root,
        url: flags.url ?? defaultRekorUrl(),
        note: flags.note ?? '',
      });
    }
    if (flags.json) {
      printJson(result);
      return 0;
    }
    process.stdout.write(`pod-lite: pinned ${result.pin.url}\n`);
    process.stdout.write(`  logID     ${result.pin.logID}\n`);
    process.stdout.write(`  key hash  ${result.pin.keyHash}\n`);
    process.stdout.write(`  trust     ${result.trustPath}\n`);
    return 0;
  }
  if (action === 'show') {
    const trust = await loadTrust(root);
    if (flags.json) {
      printJson(trust);
      return 0;
    }
    if (!Array.isArray(trust.pins) || trust.pins.length === 0) {
      process.stdout.write('pod-lite: no pinned Rekor logs. Try "pod-lite trust pin --url https://rekor.sigstage.dev" or "pod-lite trust pin --from-anchor latest".\n');
      return 0;
    }
    process.stdout.write('pod-lite: pinned Rekor logs\n');
    for (const pin of trust.pins) {
      process.stdout.write(`  ${pin.url}\n    logID ${pin.logID}  (${pin.keyHash})  pinned ${pin.pinnedAt}\n`);
    }
    return 0;
  }
  throw new PodError(`pod-lite trust: unknown action "${action}" (use pin or show)`, 'EUSAGE');
}

// ---------------------------------------------------------------------------
// Demo
// ---------------------------------------------------------------------------

async function commandDemo(tokens) {
  const { flags } = parseOptions(tokens);
  const root = flags.out
    ? path.resolve(flags.out)
    : await mkdtemp(path.join(os.tmpdir(), 'pod-demo-'));
  await mkdir(root, { recursive: true });
  await initProject(root, {
    title: 'PoD demo delivery',
    agentName: 'demo-agent',
    agentVersion: '0.1.0',
    harness: 'pod-demo',
    model: 'demo-model',
  });
  await writeFile(path.join(root, 'artifact.txt'), 'hello from pod-lite\n', 'utf8');
  await writeFile(path.join(root, 'notes.md'), '# Demo task\n\nGenerated by `pod-lite demo`.\n', 'utf8');

  const command = await runRecordedCommand(
    root,
    [process.execPath, '-e', 'console.log("demo-check-ok")'],
    { replayable: true },
  );
  await appendCheck(root, {
    name: 'demo-output',
    status: command.exitCode === 0 ? 'pass' : 'fail',
    detail: `exit ${command.exitCode}`,
    evidenceSha256: command.stdoutSha256,
  });
  await appendApproval(root, {
    action: 'approve demo delivery',
    approvedBy: 'demo-user',
    scope: 'demo',
    note: 'generated by pod-lite demo',
  });

  const sealed = await sealProject(root, { artifacts: ['artifact.txt', 'notes.md'], usd: 0 });
  const verification = await verifyManifest(sealed.manifest, { root, replay: true });
  const reviewPath = path.join(root, '.pod', `review-${sealed.manifest.id.slice(4, 16)}.html`);
  await writeFile(reviewPath, renderReviewHtml(sealed.manifest, verification, {
    lang: flags.lang === 'zh' ? 'zh' : 'en',
  }), 'utf8');

  process.stdout.write(`pod-lite demo: ${root}\n`);
  process.stdout.write(`  manifest  ${sealed.manifestPath}\n`);
  process.stdout.write(`  review    ${reviewPath}\n`);
  process.stdout.write(`  verified  ${verification.ok ? 'yes' : 'NO'}\n`);
  return verification.ok ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Runtime helpers
// ---------------------------------------------------------------------------

export function runRecordedCommand(root, argv, options = {}) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new PodError('missing command. Usage: pod-lite record -- <command...>', 'EUSAGE');
  }
  return (async () => {
    const startedAt = Date.now();
    const startedIso = new Date(startedAt).toISOString();
    const tempDir = path.join(root, '.pod', 'tmp');
    await mkdir(tempDir, { recursive: true });
    const stamp = `${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const stdoutPath = path.join(tempDir, `${stamp}.out`);
    const stderrPath = path.join(tempDir, `${stamp}.err`);
    const stdoutFd = openSync(stdoutPath, 'w');
    const stderrFd = openSync(stderrPath, 'w');
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd: root,
        // File-backed stdio instead of pipes: works inside DSH/sandboxed
        // sessions that cannot open child pipes (spawn EPERM), and keeps a
        // byte-exact copy for hashing.
        stdio: ['inherit', stdoutFd, stderrFd],
        windowsHide: true,
      });
    } catch (error) {
      closeSync(stdoutFd);
      closeSync(stderrFd);
      await rm(stdoutPath, { force: true }).catch(() => {});
      await rm(stderrPath, { force: true }).catch(() => {});
      throw new PodError(`failed to spawn "${argv[0]}": ${error.message}`, 'ESPAWN');
    }

    let exitCode;
    try {
      exitCode = await new Promise((resolve, reject) => {
        let settled = false;
        child.on('error', (error) => {
          if (settled) return;
          settled = true;
          reject(new PodError(`failed to spawn "${argv[0]}": ${error.message}`, 'ESPAWN'));
        });
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          resolve(typeof code === 'number' ? code : null);
        });
      });
    } finally {
      closeSync(stdoutFd);
      closeSync(stderrFd);
    }

    const stdout = await readFile(stdoutPath).catch(() => Buffer.alloc(0));
    const stderr = await readFile(stderrPath).catch(() => Buffer.alloc(0));
    await rm(stdoutPath, { force: true }).catch(() => {});
    await rm(stderrPath, { force: true }).catch(() => {});

    if (options.echo !== false) {
      if (stdout.length > 0) process.stdout.write(stdout);
      if (stderr.length > 0) process.stderr.write(stderr);
    }

    const event = {
      kind: 'command',
      id: `cmd-${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      argv,
      cwd: '.',
      startedAt: startedIso,
      durationMs: Date.now() - startedAt,
      exitCode,
      stdoutSha256: sha256Hex(stdout),
      stdoutBytes: stdout.length,
      stderrSha256: sha256Hex(stderr),
      stderrBytes: stderr.length,
      replayable: Boolean(options.replayable),
      stdoutPreview: truncateUtf8(stdout.toString('utf8'), 2048),
      stderrPreview: truncateUtf8(stderr.toString('utf8'), 2048),
    };
    await appendCommandEvent(root, event);
    return event;
  })();
}

function parseOptions(tokens) {
  const flags = {};
  const positional = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '--') break;
    if (token.startsWith('--')) {
      const equals = token.indexOf('=');
      const key = equals === -1 ? token.slice(2) : token.slice(2, equals);
      const inline = equals === -1 ? undefined : token.slice(equals + 1);
      if (REPEATABLE_FLAGS.has(key)) {
        const value = inline ?? tokens[++index];
        if (value === undefined) throw new PodError(`--${key} needs a value`, 'EUSAGE');
        (flags[key] ??= []).push(value);
      } else if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = inline === undefined ? true : inline !== 'false';
      } else {
        const value = inline ?? tokens[++index];
        if (value === undefined) throw new PodError(`--${key} needs a value`, 'EUSAGE');
        flags[key] = value;
      }
    } else {
      positional.push(token);
    }
  }
  return { flags, positional };
}

function splitCommand(tokens) {
  const separator = tokens.indexOf('--');
  if (separator === -1) {
    throw new PodError('missing command separator. Usage: pod-lite record -- <command...>', 'EUSAGE');
  }
  const argv = tokens.slice(separator + 1);
  if (argv.length === 0) {
    throw new PodError('missing command after "--"', 'EUSAGE');
  }
  return argv;
}

async function commandSchema(tokens) {
  const { flags } = parseOptions(tokens);
  const schemaPath = fileURLToPath(new URL('../schema/manifest.schema.json', import.meta.url));
  if (flags.json) {
    const schema = JSON.parse(await readFile(schemaPath, 'utf8'));
    printJson(schema);
    return 0;
  }
  process.stdout.write(`${schemaPath}\n`);
  return 0;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function formatMs(ms) {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function formatCounts(counts) {
  return Object.entries(counts)
    .map(([kind, count]) => `${kind}=${count}`)
    .join(' ') || 'none';
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  main()
    .then((code) => {
      if (typeof code === 'number' && code !== 0) process.exitCode = code;
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`pod-lite: ${message}\n`);
      process.exitCode = error instanceof PodError && error.code === 'EUSAGE' ? 2 : 1;
    });
}
