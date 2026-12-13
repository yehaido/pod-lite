import { fingerprintOf } from './core/keys.mjs';

/**
 * Self-contained HTML review page for a PoD manifest.
 *
 * No external assets and no network: a receipt can be opened offline and
 * reviewed by a human without installing anything. `options.lang` selects the
 * UI language (`en` default, `zh` for Simplified Chinese); the manifest content
 * and digests are language-neutral.
 */

const STRINGS = {
  en: {
    brand: 'Proof of Delivery · pod-lite v',
    untitled: '(untitled task)',
    task: 'task',
    unverified: 'UNVERIFIED',
    verified: 'VERIFIED',
    invalid: 'INVALID',
    bannerUnknown: 'This receipt has not been verified. Run <b>pod-lite verify</b> to check the signature and artifact hashes.',
    bannerOk: 'The ed25519 signature and every artifact hash match; the receipt content has not been tampered with.',
    bannerBad: 'Verification failed: signature, id or artifact hash mismatch. Do not trust this receipt.',
    statCommands: 'Recorded commands',
    statArtifacts: 'Artifacts (hashed)',
    statTools: 'Tool calls (hashed)',
    statChecks: 'Checks passed',
    statApprovals: 'Human approvals',
    agent: 'Agent',
    sealed: 'Sealed',
    workspace: 'Workspace',
    cost: 'Cost',
    model: 'model',
    signer: 'signer',
    git: 'git',
    detached: 'detached',
    noCommit: 'no-commit',
    nonGit: 'non-git workspace',
    dirty: 'dirty',
    tokens: 'tokens',
    in: 'in',
    out: 'out',
    wallClock: 'wall clock',
    checksTitle: 'Checks',
    checksCount: 'checks',
    checksEmpty: 'No checks recorded. A delivery receipt should include at least one reproducible check.',
    name: 'Name',
    status: 'Status',
    detail: 'Detail',
    evidence: 'Evidence hash',
    commandsTitle: 'Commands executed',
    commandsCount: 'commands',
    commandsEmpty: 'No commands recorded. A receipt without command evidence can be rewritten to claim anything.',
    command: 'Command',
    exit: 'Exit',
    duration: 'Duration',
    stdoutSha: 'stdout sha256',
    replay: 'Replay',
    replayable: 'replayable',
    artifactsTitle: 'Artifact hashes',
    artifactsCount: 'artifacts',
    artifactsEmpty: 'No artifacts. What the agent delivered cannot be reconstructed from this receipt.',
    path: 'Path',
    bytes: 'Bytes',
    kind: 'Kind',
    toolsTitle: 'Tool calls',
    toolsCount: 'tool calls',
    tool: 'Tool',
    started: 'Started',
    argsSha: 'args sha256',
    resultSha: 'result sha256',
    unobserved: 'unobserved',
    error: 'error',
    ok: 'ok',
    diffTitle: 'Changeset',
    diffCount: 'files',
    patch: 'patch',
    file: 'File',
    additions: '+',
    deletions: '−',
    approvalsTitle: 'Human approvals',
    approvalsCount: 'approvals',
    approvalsEmpty: 'No approvals recorded. Irreversible deliveries should carry approvals.',
    chainTitle: 'Multi-signature approval chain',
    satisfied: 'satisfied',
    pending: 'PENDING',
    policy: 'Policy',
    threshold: 'threshold',
    roles: 'roles',
    required: 'required',
    approvers: 'Approvers',
    none: 'none',
    approver: 'Approver',
    role: 'Role',
    action: 'Action',
    time: 'Time',
    timeUtc: 'Time (UTC)',
    signatureFingerprint: 'Signature fingerprint',
    noChain: 'No approval entries yet.',
    anchorTitle: 'Transparency log anchoring (Rekor)',
    inclusionVerified: 'inclusion verified',
    entry: 'Entry',
    integrated: 'Integrated',
    anchorKey: 'anchor key',
    pinnedLog: 'Pinned log key',
    pinMatch: 'match',
    pinMismatch: 'MISMATCH',
    publicLedger: 'Public ledger:',
    noWitness: 'No witness signatures yet.',
    witnessTitle: 'Independent witnesses (checkpoint cosignature)',
    checkpoint: 'Checkpoint',
    witnesses: 'Witnesses',
    thresholdLabel: 'required threshold',
    witnessVerified: 'verified',
    noteTitle: 'Note',
    envTitle: 'Environment',
    runtime: 'Runtime',
    manifestLabel: 'Manifest',
    signed: 'signed',
    rawSummary: 'View raw manifest (JSON)',
    footer: (time) => `<b>PoD-lite</b> delivery receipt · generated ${time}. Verification covers: ed25519 signature, content-addressed id, artifact sha256, optional Rekor SET/checkpoint/inclusion proof, pinned log key, witness cosignatures and the approval chain. A receipt proves the record was not tampered with; it does not prove code quality, security or business correctness. High-risk deliveries should also require replayable commands and independent tests.`,
    scope: 'scope',
    utcNote: 'All timestamps are UTC and rendered from the manifest/sidecars; local time = UTC + your timezone offset.',
  },
  zh: {
    brand: 'Proof of Delivery · pod-lite v',
    untitled: '（未命名任务）',
    task: '任务',
    unverified: '未验证',
    verified: '已验证',
    invalid: '验证失败',
    bannerUnknown: '这是未经验证的凭证页面。运行 <b>pod-lite verify</b> 校验签名与产物哈希。',
    bannerOk: 'ed25519 签名与全部产物哈希均通过校验；凭证内容未被篡改。',
    bannerBad: '校验未通过：签名、id 或产物哈希不匹配，请勿采信本凭证。',
    statCommands: '记录的命令',
    statArtifacts: '产物（已哈希）',
    statTools: '工具调用（已哈希）',
    statChecks: '通过的检查',
    statApprovals: '人类审批记录',
    agent: 'Agent',
    sealed: '封存',
    workspace: '工作区',
    cost: '成本',
    model: '模型',
    signer: '签名者',
    git: 'git',
    detached: 'detached',
    noCommit: '无 commit',
    nonGit: '非 git 工作区',
    dirty: 'dirty',
    tokens: 'tokens',
    in: '输入',
    out: '输出',
    wallClock: '实际耗时',
    checksTitle: '检查项',
    checksCount: '项检查',
    checksEmpty: '没有记录检查项。交付凭证建议至少包含一个可复现的检查。',
    name: '名称',
    status: '状态',
    detail: '详情',
    evidence: '证据哈希',
    commandsTitle: '已执行的命令',
    commandsCount: '条命令',
    commandsEmpty: '没有记录命令。没有命令证据的交付凭证可以被重写成任何结论。',
    command: '命令',
    exit: '退出码',
    duration: '耗时',
    stdoutSha: 'stdout sha256',
    replay: '重放',
    replayable: '可重放',
    artifactsTitle: '产物哈希',
    artifactsCount: '个产物',
    artifactsEmpty: '没有产物。Agent 交付了什么，无法从这份凭证复原。',
    path: '路径',
    bytes: '字节',
    kind: '类型',
    toolsTitle: '工具调用',
    toolsCount: '条工具调用',
    tool: '工具',
    started: '开始',
    argsSha: 'args sha256',
    resultSha: '结果 sha256',
    unobserved: '未观测',
    error: '错误',
    ok: '正常',
    diffTitle: '变更集',
    diffCount: '个文件',
    patch: 'patch',
    file: '文件',
    additions: '+',
    deletions: '−',
    approvalsTitle: '人类审批',
    approvalsCount: '条审批',
    approvalsEmpty: '没有审批记录。涉及不可逆操作的交付应附审批。',
    chainTitle: '多签审批链',
    satisfied: '已满足',
    pending: '待满足',
    policy: '策略',
    threshold: '阈值',
    roles: '角色',
    required: '必需',
    approvers: '审批人',
    none: '无',
    approver: '审批人',
    role: '角色',
    action: '动作',
    time: '时间',
    timeUtc: '时间（UTC）',
    signatureFingerprint: '签名指纹',
    noChain: '尚未产生审批记录。',
    anchorTitle: '透明日志锚定（Rekor）',
    inclusionVerified: '包含证明已验证',
    entry: '条目',
    integrated: '集成时间',
    anchorKey: 'anchor key',
    pinnedLog: 'Pinned log key',
    pinMatch: '匹配',
    pinMismatch: '不匹配',
    publicLedger: '公开账本：',
    noWitness: '尚未产生见证签名。',
    witnessTitle: '独立见证（checkpoint cosignature）',
    checkpoint: 'Checkpoint',
    witnesses: '见证人',
    thresholdLabel: '要求阈值',
    witnessVerified: '已验证',
    noteTitle: '备注',
    envTitle: '环境',
    runtime: '运行时',
    manifestLabel: 'Manifest',
    signed: '签名时间',
    rawSummary: '查看原始 manifest（JSON）',
    footer: (time) => `<b>PoD-lite</b> 交付凭证 · 生成于 ${time}。验证事项：ed25519 签名、内容寻址 id、产物 sha256、可选的 Rekor SET/checkpoint/包含证明、固定日志公钥、witness cosignature 与审批链。凭证证明"这份记录未被篡改"，不证明代码质量、安全性或业务正确性；高风险的交付还应要求可重放命令与独立测试。`,
    scope: 'scope',
    utcNote: '所有时间戳均为 UTC；本地时间 = UTC + 你的时区偏移。',
  },
};

export function renderReviewHtml(manifest, verification = null, options = {}) {
  const lang = options.lang === 'zh' ? 'zh' : 'en';
  const t = STRINGS[lang];
  const verified = verification ? verification.ok : null;
  const checks = Array.isArray(manifest.checks) ? manifest.checks : [];
  const passed = checks.filter((check) => check.status === 'pass').length;
  const failed = checks.filter((check) => check.status === 'fail').length;
  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  const commands = Array.isArray(manifest.commands) ? manifest.commands : [];
  const tools = Array.isArray(manifest.tools) ? manifest.tools : [];
  const approvals = Array.isArray(manifest.approvals) ? manifest.approvals : [];
  const diffFiles = Array.isArray(manifest.diff?.files) ? manifest.diff.files : [];
  const totalBytes = artifacts.reduce((sum, artifact) => sum + (artifact.bytes ?? 0), 0);
  const fingerprint = manifest.signer?.publicKey ? fingerprintOf(manifest.signer.publicKey) : 'unknown';
  const statusText = verified === null ? t.unverified : verified ? t.verified : t.invalid;
  const statusClass = verified === null ? 'warn' : verified ? 'ok' : 'bad';

  return `<!DOCTYPE html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.brand)}${esc(manifest.podVersion)} · ${esc(manifest.task?.title ?? manifest.id)}</title>
<style>
  :root {
    --bg:#0b0f14; --panel:#111820; --panel2:#0e141b; --line:#1e2a36;
    --txt:#e9eff7; --dim:#93a3b5; --faint:#617184;
    --mint:#64e6b3; --blue:#5bc0ff; --amber:#ffbf66; --red:#ff7b72;
    --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
    --sans:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  }
  *{box-sizing:border-box}
  body{margin:0;background:radial-gradient(900px 500px at 80% -10%, rgba(91,192,255,.10), transparent 60%),var(--bg);color:var(--txt);font-family:var(--sans);line-height:1.55}
  .wrap{max-width:1080px;margin:0 auto;padding:44px 26px 72px}
  .brand{display:flex;align-items:center;gap:10px;color:var(--mint);font-size:12px;font-weight:700;letter-spacing:.18em;text-transform:uppercase}
  .brand:before{content:"";width:26px;height:1px;background:var(--mint)}
  h1{font-size:clamp(26px,3.6vw,38px);line-height:1.2;letter-spacing:-.01em;margin:14px 0 8px;font-weight:800}
  .task-id{font-family:var(--mono);font-size:12px;color:var(--dim);word-break:break-all}
  .banner{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:22px 0 6px;border:1px solid var(--line);border-radius:12px;padding:13px 16px;background:var(--panel)}
  .banner.ok{border-color:rgba(100,230,179,.45);background:linear-gradient(90deg,rgba(100,230,179,.10),var(--panel2))}
  .banner.bad{border-color:rgba(255,123,114,.5);background:linear-gradient(90deg,rgba(255,123,114,.10),var(--panel2))}
  .banner.warn{border-color:rgba(255,191,102,.4);background:linear-gradient(90deg,rgba(255,191,102,.08),var(--panel2))}
  .chip{font-size:12px;font-weight:700;padding:3px 10px;border-radius:999px;border:1px solid var(--line)}
  .chip.ok{color:var(--mint);border-color:rgba(100,230,179,.4)}
  .chip.bad{color:var(--red);border-color:rgba(255,123,114,.45)}
  .chip.warn{color:var(--amber);border-color:rgba(255,191,102,.4)}
  .banner p{margin:0;font-size:13px;color:var(--dim)}
  .banner b{color:var(--txt)}
  .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:11px;margin:18px 0 0}
  .stat{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
  .stat .n{font-size:24px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
  .stat .l{font-size:11.5px;color:var(--faint);margin-top:2px}
  .stat .n small{font-size:12px;color:var(--faint);font-weight:500}
  .meta{display:grid;grid-template-columns:1fr 1fr;gap:11px;margin-top:11px}
  .meta .cell{background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:13px 16px;min-width:0}
  .k{font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--faint);margin-bottom:4px}
  .v{font-size:13px;color:var(--dim);overflow-wrap:anywhere}
  .v b{color:var(--txt);font-weight:650}
  .mono{font-family:var(--mono);font-size:12px}
  section{margin-top:34px}
  h2{font-size:15.5px;letter-spacing:.02em;margin:0 0 12px;padding-bottom:9px;border-bottom:1px solid var(--line);display:flex;align-items:baseline;gap:9px}
  h2 span{font-size:11px;color:var(--faint);font-weight:500}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th{text-align:left;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);font-weight:600;padding:7px 9px;border-bottom:1px solid var(--line)}
  td{padding:8px 9px;border-bottom:1px solid rgba(30,42,54,.65);color:var(--dim);vertical-align:top}
  td:first-child{color:var(--txt)}
  .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  .badge{display:inline-block;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;border:1px solid var(--line);white-space:nowrap}
  .badge.pass{color:var(--mint);border-color:rgba(100,230,179,.4)}
  .badge.fail{color:var(--red);border-color:rgba(255,123,114,.45)}
  .badge.skip{color:var(--faint)}
  .badge.replay{color:var(--blue);border-color:rgba(91,192,255,.4)}
  .empty{color:var(--faint);font-size:12.5px;padding:10px 2px}
  .hash{font-family:var(--mono);font-size:11.5px;color:var(--faint)}
  .list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
  .list li{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:11px 14px;font-size:12.5px;color:var(--dim)}
  .list li b{color:var(--txt);font-weight:600}
  details{margin-top:18px;border:1px solid var(--line);border-radius:12px;background:var(--panel2);padding:12px 16px}
  summary{cursor:pointer;font-size:12.5px;color:var(--dim);font-weight:600}
  pre{margin:12px 0 0;max-height:420px;overflow:auto;font-family:var(--mono);font-size:11px;line-height:1.5;color:var(--dim);background:#080d12;border:1px solid var(--line);border-radius:8px;padding:12px}
  footer{margin-top:44px;border-top:1px solid var(--line);padding-top:16px;color:var(--faint);font-size:11.5px}
  footer b{color:var(--dim)}
  @media(max-width:860px){.grid{grid-template-columns:repeat(2,1fr)}.meta{grid-template-columns:1fr}}
  @media print{body{background:#fff;color:#111}.wrap{max-width:none}.stat,.meta .cell,.list li,details{border-color:#ddd;background:#fafafa}h2{border-color:#ddd}.hash,.task-id,footer{color:#666}}
</style>
</head>
<body>
<div class="wrap">
  <div class="brand">${esc(t.brand)}${esc(manifest.podVersion)}</div>
  <h1>${esc(manifest.task?.title ?? t.untitled)}</h1>
  <div class="task-id">${esc(manifest.id)} · ${esc(t.task)} ${esc(manifest.task?.id ?? 'unknown')}</div>

  <div class="banner ${statusClass}">
    <span class="chip ${statusClass}">${esc(statusText)}</span>
    <p>${verified === null ? t.bannerUnknown : verified ? t.bannerOk : t.bannerBad}</p>
  </div>

  <div class="grid">
    <div class="stat"><div class="n">${commands.length}</div><div class="l">${esc(t.statCommands)}</div></div>
    <div class="stat"><div class="n">${artifacts.length} <small>· ${fmtBytes(totalBytes)}</small></div><div class="l">${esc(t.statArtifacts)}</div></div>
    <div class="stat"><div class="n">${tools.length}</div><div class="l">${esc(t.statTools)}</div></div>
    <div class="stat"><div class="n">${passed}<small> / ${passed + failed}</small></div><div class="l">${esc(t.statChecks)}</div></div>
    <div class="stat"><div class="n">${approvals.length}</div><div class="l">${esc(t.statApprovals)}</div></div>
  </div>

  <div class="meta">
    <div class="cell"><div class="k">${esc(t.agent)}</div><div class="v"><b>${esc(manifest.agent?.name ?? 'unknown')}</b> ${esc(manifest.agent?.version ?? '')} · ${esc(manifest.agent?.harness ?? '')}</div><div class="v">${esc(t.model)} <b>${esc(manifest.agent?.model ?? 'unknown')}</b></div></div>
    <div class="cell"><div class="k">${esc(t.sealed)}</div><div class="v">${esc(fmtTime(manifest.createdAt))}</div><div class="v">${esc(t.signer)} <span class="mono">${esc(fingerprint)}</span></div></div>
    <div class="cell"><div class="k">${esc(t.workspace)}</div><div class="v">${manifest.workspace?.gitRepo ? `${t.git} <b>${esc(manifest.workspace?.branch ?? t.detached)}</b> @ ${esc((manifest.workspace?.baseCommit ?? '').slice(0, 12) || t.noCommit)}` : t.nonGit}</div><div class="v">${esc(t.dirty)} <b>${manifest.workspace?.dirty ? 'yes' : 'no'}</b></div></div>
    <div class="cell"><div class="k">${esc(t.cost)}</div><div class="v">${esc(t.tokens)} <b>${fmtNumber(manifest.cost?.tokensIn)}</b> ${esc(t.in)} / <b>${fmtNumber(manifest.cost?.tokensOut)}</b> ${esc(t.out)}</div><div class="v">${esc(t.wallClock)} <b>${fmtDuration(manifest.cost?.wallClockMs ?? 0)}</b></div></div>
  </div>

  <section>
    <h2>${esc(t.checksTitle)} <span>${checks.length} ${esc(t.checksCount)}</span></h2>
    ${checks.length === 0
      ? `<div class="empty">${esc(t.checksEmpty)}</div>`
      : `<table><thead><tr><th>${esc(t.name)}</th><th>${esc(t.status)}</th><th>${esc(t.detail)}</th><th>${esc(t.evidence)}</th></tr></thead><tbody>
        ${checks.map((check) => `<tr><td>${esc(check.name)}</td><td><span class="badge ${esc(check.status)}">${esc(check.status)}</span></td><td>${esc(check.detail ?? '')}</td><td><span class="hash">${esc(shortHash(check.evidenceSha256))}</span></td></tr>`).join('')}
      </tbody></table>`}
  </section>

  <section>
    <h2>${esc(t.commandsTitle)} <span>${commands.length} ${esc(t.commandsCount)}</span></h2>
    ${commands.length === 0
      ? `<div class="empty">${esc(t.commandsEmpty)}</div>`
      : `<table><thead><tr><th>${esc(t.command)}</th><th class="num">${esc(t.exit)}</th><th class="num">${esc(t.duration)}</th><th>${esc(t.stdoutSha)}</th><th>${esc(t.replay)}</th></tr></thead><tbody>
        ${commands.map((command) => `<tr><td class="mono">${esc((command.argv ?? []).join(' '))}</td><td class="num">${esc(String(command.exitCode ?? '-'))}</td><td class="num">${fmtDuration(command.durationMs ?? 0)}</td><td><span class="hash">${esc(shortHash(command.stdoutSha256))}</span></td><td>${command.replayable ? `<span class="badge replay">${esc(t.replayable)}</span>` : '—'}</td></tr>`).join('')}
      </tbody></table>`}
  </section>

  <section>
    <h2>${esc(t.artifactsTitle)} <span>${artifacts.length} ${esc(t.artifactsCount)}</span></h2>
    ${artifacts.length === 0
      ? `<div class="empty">${esc(t.artifactsEmpty)}</div>`
      : `<table><thead><tr><th>${esc(t.path)}</th><th class="num">${esc(t.bytes)}</th><th>sha256</th><th>${esc(t.kind)}</th></tr></thead><tbody>
        ${artifacts.map((artifact) => `<tr><td class="mono">${esc(artifact.path)}</td><td class="num">${fmtBytes(artifact.bytes)}</td><td><span class="hash">${esc(shortHash(artifact.sha256))}</span></td><td>${esc(artifact.kind ?? 'file')}</td></tr>`).join('')}
      </tbody></table>`}
  </section>

  ${tools.length > 0
    ? `<section>
    <h2>${esc(t.toolsTitle)} <span>${tools.length} ${esc(t.toolsCount)}</span></h2>
    <table><thead><tr><th>${esc(t.tool)}</th><th>${esc(t.started)}</th><th>${esc(t.argsSha)}</th><th>${esc(t.resultSha)}</th><th>${esc(t.status)}</th></tr></thead><tbody>
      ${tools.map((tool) => `<tr><td class="mono">${esc(tool.tool)}</td><td>${esc(fmtTime(tool.startedAt))}</td><td><span class="hash">${esc(shortHash(tool.argsSha256))}</span></td><td><span class="hash">${esc(shortHash(tool.outputSha256))}</span></td><td>${tool.isError === true ? `<span class="badge fail">${esc(t.error)}</span>` : tool.isError === false ? `<span class="badge pass">${esc(t.ok)}</span>` : `<span class="badge skip">${esc(t.unobserved)}</span>`}</td></tr>`).join('')}
    </tbody></table>
  </section>`
    : ''}

  ${diffFiles.length > 0
    ? `<section>
    <h2>${esc(t.diffTitle)} <span>${diffFiles.length} ${esc(t.diffCount)} · ${esc(t.patch)} ${esc(shortHash(manifest.diff?.patchSha256))}</span></h2>
    <table><thead><tr><th>${esc(t.file)}</th><th>${esc(t.status)}</th><th class="num">${esc(t.additions)}</th><th class="num">${esc(t.deletions)}</th><th>sha256</th></tr></thead><tbody>
      ${diffFiles.map((file) => `<tr><td class="mono">${esc(file.path)}</td><td>${esc(file.status)}</td><td class="num">${file.additions ?? 0}</td><td class="num">${file.deletions ?? 0}</td><td><span class="hash">${esc(shortHash(file.sha256))}</span></td></tr>`).join('')}
    </tbody></table>
  </section>`
    : ''}

  <section>
    <h2>${esc(t.approvalsTitle)} <span>${approvals.length} ${esc(t.approvalsCount)}</span></h2>
    ${approvals.length === 0
      ? `<div class="empty">${esc(t.approvalsEmpty)}</div>`
      : `<ul class="list">${approvals.map((approval) => `<li><b>${esc(approval.action)}</b> · ${esc(approval.approvedBy)} @ ${esc(fmtTime(approval.at))}<br><span class="hash">${esc(t.scope)}: ${esc(approval.scope)}</span>${approval.note ? `<br>${esc(approval.note)}` : ''}</li>`).join('')}</ul>`}
  </section>

  ${options.approval
    ? `<section>
    <h2>${esc(t.chainTitle)} <span>${options.approval.summary.distinctApprovers}/${options.approval.summary.policy.threshold} ${esc(t.approvers)} · ${options.approval.ok ? esc(t.satisfied) : esc(t.pending)}</span></h2>
    <div class="meta">
      <div class="cell"><div class="k">${esc(t.policy)}</div><div class="v">${esc(t.threshold)} <b>${options.approval.summary.policy.threshold}</b> · ${esc(t.roles)} <b>${esc(options.approval.summary.policy.roles.join(', ') || t.none)}</b></div><div class="v">${esc(t.required)}: <b>${esc(options.approval.summary.policy.requireRoles.join(', ') || t.none)}</b></div></div>
      <div class="cell"><div class="k">${esc(t.approvers)}</div><div class="v"><b>${esc(options.approval.summary.approvers.join(', ') || t.none)}</b></div><div class="v">${esc(t.roles)}: ${esc(options.approval.summary.roles.join(', ') || t.none)}</div></div>
    </div>
    ${Array.isArray(options.approvalChain?.approvals) && options.approvalChain.approvals.length > 0
      ? `<table style="margin-top:12px"><thead><tr><th>#</th><th>${esc(t.approver)}</th><th>${esc(t.role)}</th><th>${esc(t.action)}</th><th>${esc(t.timeUtc)}</th><th>${esc(t.signatureFingerprint)}</th></tr></thead><tbody>
        ${options.approvalChain.approvals.map((entry, index) => `<tr><td>${index + 1}</td><td>${esc(entry.payload.by)}</td><td>${esc(entry.payload.role)}</td><td>${esc(entry.payload.action)}</td><td>${esc(fmtTime(entry.payload.at))}</td><td><span class="hash">${esc(shortHash(Buffer.from(entry.signature, 'base64').toString('hex')))}</span></td></tr>`).join('')}
      </tbody></table>`
      : `<div class="empty">${esc(t.noChain)}</div>`}
  </section>`
    : ''}

  ${options.anchor
    ? `<section>
    <h2>${esc(t.anchorTitle)} <span>${options.anchor.ok ? esc(t.inclusionVerified) : esc(t.invalid)}</span></h2>
    <div class="meta">
      <div class="cell"><div class="k">${esc(t.entry)}</div><div class="v"><b>${esc(options.anchor.anchor.uuid)}</b></div><div class="v">logIndex <b>${esc(String(options.anchor.anchor.logIndex))}</b> · treeSize <b>${esc(String(options.anchor.anchor.treeSize ?? '?'))}</b></div></div>
      <div class="cell"><div class="k">${esc(t.integrated)}</div><div class="v">${esc(fmtTime(new Date((options.anchor.anchor.integratedTime ?? 0) * 1000).toISOString()))}</div><div class="v">${esc(t.anchorKey)} <span class="mono">${esc(options.anchor.anchor.fingerprint)}</span></div></div>
    </div>
    ${options.pin ? `<div class="empty" style="color:var(--dim)">${esc(t.pinnedLog)}: <b>${options.pin.ok ? esc(t.pinMatch) : esc(t.pinMismatch)}</b> · <span class="mono">${esc(options.pin.pin?.logID ?? '')}</span></div>` : ''}
    <div class="empty" style="color:var(--dim)">${esc(t.publicLedger)} <a href="${esc(options.anchor.anchor.entryUrl)}" style="color:var(--blue)">${esc(options.anchor.anchor.entryUrl)}</a></div>
  </section>`
    : ''}

  ${options.witness
    ? `<section>
    <h2>${esc(t.witnessTitle)} <span>${options.witness.summary.distinctWitnesses}/${options.witness.summary.threshold} ${esc(t.witnesses)} · ${options.witness.ok ? esc(t.witnessVerified) : esc(t.invalid)}</span></h2>
    <div class="meta">
      <div class="cell"><div class="k">${esc(t.checkpoint)}</div><div class="v">${esc(options.witness.summary.origin ?? '?')}</div><div class="v">size <b>${esc(String(options.witness.summary.treeSize ?? '?'))}</b> · root <span class="mono">${esc(shortHash(options.witness.summary.rootHash))}</span></div></div>
      <div class="cell"><div class="k">${esc(t.witnesses)}</div><div class="v"><b>${esc(options.witness.summary.witnesses.join(', ') || t.none)}</b></div><div class="v">${esc(t.thresholdLabel)} <b>${esc(String(options.witness.summary.threshold))}</b></div></div>
    </div>
    ${Array.isArray(options.witnessRecord?.witnesses) && options.witnessRecord.witnesses.length > 0
      ? `<table style="margin-top:12px"><thead><tr><th>#</th><th>${esc(t.witnesses)}</th><th>${esc(t.role)}</th><th>${esc(t.timeUtc)}</th><th>${esc(t.signatureFingerprint)}</th></tr></thead><tbody>
        ${options.witnessRecord.witnesses.map((entry, index) => `<tr><td>${index + 1}</td><td>${esc(entry.payload.by)}</td><td>${esc(entry.payload.role)}</td><td>${esc(fmtTime(entry.payload.at))}</td><td><span class="hash">${esc(shortHash(Buffer.from(entry.signature, 'base64').toString('hex')))}</span></td></tr>`).join('')}
      </tbody></table>`
      : `<div class="empty">${esc(t.noWitness)}</div>`}
  </section>`
    : ''}

  ${manifest.note ? `<section><h2>${esc(t.noteTitle)}</h2><div class="empty" style="color:var(--dim)">${esc(manifest.note)}</div></section>` : ''}

  <section>
    <h2>${esc(t.envTitle)}</h2>
    <div class="meta">
      <div class="cell"><div class="k">${esc(t.runtime)}</div><div class="v">${esc(manifest.environment?.os ?? '?')} / ${esc(manifest.environment?.arch ?? '?')} · node ${esc(manifest.environment?.node ?? '?')}</div></div>
      <div class="cell"><div class="k">${esc(t.manifestLabel)}</div><div class="v">pod v${esc(manifest.podVersion)} · ${fmtBytes(byteLength(JSON.stringify(manifest)))} · ${esc(t.signed)} ${esc(fmtTime(manifest.signer?.signedAt ?? manifest.createdAt))}</div></div>
    </div>
  </section>

  <details>
    <summary>${esc(t.rawSummary)}</summary>
    <pre>${esc(JSON.stringify(manifest, null, 2))}</pre>
  </details>

  <footer>
    ${t.footer(esc(fmtTime(options.generatedAt ?? new Date().toISOString())))}
    <br>${esc(t.utcNote)}
  </footer>
</div>
</body>
</html>`;
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function shortHash(hash) {
  if (!hash) return '—';
  return `${String(hash).slice(0, 12)}…${String(hash).slice(-4)}`;
}

function fmtBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}

function fmtTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return `${date.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '')} UTC`;
}

function fmtNumber(value) {
  if (value === null || value === undefined) return '—';
  return Number(value).toLocaleString('en-US');
}

function fmtDuration(ms) {
  const value = Number(ms) || 0;
  if (value < 1000) return `${value} ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`;
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`;
}

function byteLength(text) {
  return Buffer.byteLength(String(text ?? ''), 'utf8');
}
