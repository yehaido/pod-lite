# PoD-lite — Proof of Delivery for Agent work

**给 Agent 的每一次交付发一张可独立复现、可签名验证的"交付凭证"。**

Agent 说"任务完成"的时候，交付物到底是什么？谁在什么环境下跑了哪些命令？测试真的过了吗？改动的文件有没有被后改过？谁批准了不可逆操作？PoD-lite 把这些证据封存进一份 manifest，用 ed25519 签名，并提供一个 3 分钟能看完的 HTML 审查页。

> 定位：**Agent 界的 SLSA provenance**——不生产日志，生产"证明"。

## 30 秒体验

```bash
node src/cli.mjs demo
```

它会在临时目录里生成一个完整示例（命令证据、检查、审批、产物哈希、签名），自动验证并渲染 `review-*.html`。仓库内还有一个已提交的示例：[`examples/demo/`](examples/demo/)。

## 它证明什么，不证明什么

**证明（可机械校验）：**
- 这份 manifest 自封存后**未被篡改**（内容寻址 id + ed25519 签名）；
- 交付时列出的每个产物**当时就是那个字节**（sha256 逐文件校验）；
- 记录了哪些命令被执行、退出码、耗时、stdout/stderr 哈希；
- 哪些检查通过/失败、谁在什么时候批准了什么；
- 如果命令标记为 `replayable`，可以在干净工作区**重放并比对退出码/输出哈希**。

**不证明：**
- 代码质量、安全性、业务正确性；
- 记录里的 agent 身份属实（签名只证明"这把 key 签了这份记录"，不证明操作者是人）；
- 未列入 artifacts 的文件没有被改动过；
- 测试覆盖了所有风险。凭证是**审查的起点**，不是终点。

## 快速开始

```bash
# 1. 初始化：生成项目状态和 ed25519 私钥（.pod/keys，永不入库）
node src/cli.mjs init --title "修复支付回调幂等" --agent "claude-code" --model "opus"

# 2. 记录证据
node src/cli.mjs check --name "unit tests" -- npm test        # 命令 + 通过/失败检查
node src/cli.mjs record --replayable -- node scripts/smoke.mjs # 可重放的命令
node src/cli.mjs note --kind approval --action "允许合并 PR" --by alice --scope merge

# 3. 封存凭证（自动收集 git diff、事件日志、产物哈希并签名）
node src/cli.mjs seal --artifact src --artifact README.md

# 4. 验证 + 人看的审查页
node src/cli.mjs verify latest --replay
node src/cli.mjs render latest
```

> 建议把 `pod` 安装到 PATH：`npm link` 或 `npm i -g .`，之后命令简写为 `pod ...`。

### 命令

| 命令 | 作用 |
| --- | --- |
| `pod init` | 初始化 `.pod/`：配置 + ed25519 密钥对 |
| `pod record -- <cmd>` | 执行并记录一条命令（stdout/stderr 哈希 + 预览） |
| `pod check --name <n> -- <cmd>` | 记录命令并将其作为一次检查（退出码→pass/fail） |
| `pod note --kind approval --action <a> --by <who>` | 记录人类审批 |
| `pod seal [--artifact <p>]...` | 构建并签名 manifest（`latest` + `.pod/manifests/*.json`） |
| `pod verify [latest\|<file>] [--replay] [--strict]` | 校验签名、id、产物哈希；可选重放命令 |
| `pod render [latest\|<file>]` | 生成自包含 HTML 审查页 |
| `pod anchor [latest\|<file>] [--staging\|--url <rekor>] [--dry-run]` | 把凭证哈希写进 Sigstore Rekor 透明日志 |
| `pod anchor-verify [latest\|<file>] [--online]` | 校验 Rekor 条目、签名与 Merkle 包含证明 |
| `pod trust pin [--url <rekor>]` / `pod trust pin --from-anchor latest` | 固定信任的 Rekor 日志公钥（写 `.pod/trust/rekor.json`） |
| `pod trust show` | 查看已固定的透明日志身份 |
| `pod witness keygen --name <w> --role witness` | 生成独立见证人密钥并登记公钥 |
| `pod witness sign [latest\|<file>] --by <w>` | 对 Rekor checkpoint 做独立 cosignature |
| `pod witness verify [latest\|<file>] [--threshold n]` | 校验见证签名与阈值 |
| `pod keygen --name <approver> --role <role>` | 生成审批人 ed25519 密钥并登记公钥/角色 |
| `pod approve [latest\|<file>] --by <name> --action <text>` | 追加一条签名审批（哈希链） |
| `pod approvals [latest\|<file>]` | 查看审批链与阈值/角色是否满足 |
| `pod status` | 查看项目状态与证据统计 |
| `pod demo` | 生成端到端示例 |
| `pod schema` | 输出 v0.1 JSON Schema 路径 |

所有命令支持 `--dir <workspace>`、`--json`（部分命令）。

## Manifest v0.1

Schema：[`schema/manifest.schema.json`](schema/manifest.schema.json)。14 个必填字段：

| 字段 | 内容 |
| --- | --- |
| `podVersion` / `id` / `createdAt` | 格式版本、内容寻址（`pod:sha256`）、封存时间 |
| `task` | 任务 id、标题、来源、prompt 哈希（不存 prompt 原文） |
| `agent` | agent 名称/版本/harness/model/sessionId |
| `workspace` | 是否 git、base commit、分支、是否 dirty |
| `diff` | patch 哈希 + 文件级 status/additions/deletions/sha256 |
| `commands` | argv、cwd、时间、耗时、退出码、stdout/stderr 哈希与预览 |
| `tools` | 可选：插件采集的工具调用/结果（按 callId 配对，哈希） |
| `artifacts` | 产物路径、大小、sha256、类型 |
| `checks` | 检查名、状态、详情、证据哈希 |
| `approvals` | 谁在何时批准了什么、scope、备注 |
| `cost` | tokens in/out、美元、wall clock |
| `environment` | OS/arch/node/cwd |
| `signer` | ed25519 公钥、签名、签名时间 |

签名覆盖 canonical JSON（对象 key 递归排序）后的完整 payload；`id` 是同一 payload 的 sha256。因此**改一个字节，id 和签名同时失效**——`pod verify` 会明确告出是哪一项。

## DSH 插件：自动采集会话证据

`plugin/` 是一个 Host-only DSH bundle（`engines.dsh: ^0.3.0-rc.1`）：它订阅 `session/event`，把工具调用/结果、token 用量、回合结束写入 `<workspace>/.pod/events.jsonl`，供 `pod seal` 直接消费。

安装：DSH → **Plugins** → **Add plugin** → 选择本地目录 `pod/plugin/`（或由插件管理器安装该目录）。配置位于 `cordis.patch.yml`：

```yaml
- insert:
    - id: pod-lite-events
      name: pod-lite-dsh-events
      config:
        enabled: true
        dir: .pod            # 写入 <session cwd>/.pod/
        maxPreviewBytes: 2048
```

隐私：只存**哈希 + 有界预览**，不存完整 payload；工具参数预览仍可能含敏感文本，**请把 `.pod/` 的关键文件排除出版本控制**（仓库 `.gitignore` 已给出模板）。插件不注册工具、不改 prompt、不发起模型请求；关闭后 CLI 仍可工作，只是失去自动采集的原始证据。

## Sigstore / Rekor 透明日志锚定

`pod anchor` 把**凭证文件本身的哈希**写进 Rekor 的 `hashedrekord` 条目：一个独立的 ECDSA P-256 "anchor key"（`.pod/keys/rekor-anchor.pem`）对 manifest 字节签名，Rekor 验证后返回带时间戳的公开条目。

```bash
pod anchor latest --staging            # 写入 Sigstore 测试日志 rekor.sigstage.dev
pod anchor latest                      # 写入生产日志 rekor.sigstore.dev（需谨慎）
pod anchor latest --pin                # 锚定并固定该日志公钥（TOFU）
pod trust pin --url https://rekor.sigstage.dev   # 或单独固定日志公钥
pod verify latest --online --require-anchor
pod verify latest --online --require-anchor --require-pinned-log
pod anchor-verify latest --online      # 单看锚定：签名 + Merkle 包含证明 + 在线回查
```

锚定文件在 `.pod/anchors/<manifest-short>.json`，包含：Rekor URL、UUID、logIndex、integratedTime、条目 body、**日志公钥**、SET（signed entry timestamp）、checkpoint、inclusion proof、anchor 公钥。验证覆盖：

1. 锚定记录的 manifest 哈希 = 当前 manifest 文件 sha256；
2. Rekor 条目里的摘要一致，且条目公钥 = anchor key；
3. ECDSA 签名对 manifest 字节校验通过；
4. 日志公钥的 SPKI sha256 = Rekor 条目 `logID`，且与 checkpoint 内嵌的 4 字节 key hash 一致；
5. **SET 验签**：日志公钥对 canonical JSON（body/integratedTime/logID/logIndex）的 ECDSA-SHA256 签名；
6. **checkpoint 验签**：日志公钥对 signed note 文本的签名，并确认 checkpoint 的 treeSize / rootHash 与 inclusion proof 一致；
7. RFC 6962 Merkle 包含证明重建出的 root hash 与证明一致；
8. `--online` 额外回查 Rekor API，确认该 UUID 的条目 body 未变、当前日志公钥与锚定时一致。

**信任边界（诚实声明）**：PoD 在锚定时通过 HTTPS 从 Rekor 拉取日志公钥并写入锚定记录，验证时用该公钥校验 SET 与 checkpoint；这能证明条目确由该日志签名、且包含证明与签名 checkpoint 一致，但**尚未接入 Sigstore TUF 信任根，也没有 witness cosignature**——如果首次拉取日志公钥时 TLS/服务端已被攻破，仍可能被误导。生产级锚定建议固定已知 logID / TUF 根并做多日志交叉见证。另外锚定会把 manifest 元数据（路径、哈希、审批文本）公开到公共日志，敏感项目请使用自建 Rekor 或先脱敏。

`.pod/trust/rekor.json` 是对上述风险的工程化缓解：把第一次信任的日志公钥按 URL 固定下来（类似 lockfile），之后 `--require-pinned-log` 会拒绝任何 logID/公钥不一致的锚定。它是 TUF 的轻量替代，应随代码评审一起提交。

## 独立见证（witness cosignature）

Rekor 自己签名 checkpoint，但如果只有一家日志，它仍可能对不同观察者展示不同树头（split view）。PoD 支持独立见证人对**同一 checkpoint** 做二次签名：

```bash
pod witness keygen --name w1 --role witness
pod witness sign latest --by w1
pod witness verify latest --threshold 1
pod verify latest --online --require-anchor --require-witness --witness-threshold 1
```

- 见证记录在 `.pod/anchors/<manifest-short>.witness.json`，签名 payload 绑定 anchor UUID、Rekor URL、logID、checkpoint origin/size/rootHash 与 checkpoint 原文 sha256；
- 见证人公钥登记在 `.pod/witnesses/registry.json`，私钥在 `.pod/witnesses/<name>.pem`，应交给不运营该 CI 的独立团队/个人保管；
- `--require-witness --witness-threshold N` 可以要求 N 个不同见证人的 cosignature；CI 模板支持用独立的 `POD_WITNESS_KEY` secret 完成见证步骤。

这是"多日志/多操作者交叉见证"的本地可运行版本；真正的网络化 witness 服务（如 Sigsum/Witness Network）是后续接入点。

## 多签审批链

```bash
pod init --threshold 2 --roles reviewer,maintainer --require-role maintainer
pod keygen --name alice --role reviewer
pod keygen --name bob --role maintainer
pod approve latest --by alice --action "review passed" --scope merge
pod approve latest --by bob   --action "approve merge"  --scope merge
pod verify latest --require-approvals
pod approvals latest
```

每条审批签名一个 payload，绑定：manifest id + manifest 文件 sha256 + 链上序号 + 上一条签名的哈希 + 审批人/角色/动作/时间 + **策略哈希**。因此不能重排、插入、移植到别的凭证，也不能通过改 `.pod/approvals/*.json` 里的 policy 来偷偷降低阈值。审批人公钥与角色登记在 `.pod/approvers/registry.json`；私钥在 `.pod/approvers/<name>.pem`，只留在各自机器上（团队应只提交 registry 与 approvals，不提交私钥）。

信任边界：PoD 验证的是"**注册表里的这些 key 签了这些审批**"。注册表本身如何分发、谁有权改角色，属于团队身份治理，需要 out-of-band 信任（例如把 registry 纳入代码评审或企业 IdP）。

## 沙箱/CI 兼容性

- **不依赖子进程管道**：`record` 与 `replay` 用临时文件承接 stdout/stderr（DSH file sandbox 下 `spawn` 的 piped stdio 会 `EPERM`），字节精确、可哈希。
- **零运行时依赖**：只用 Node ≥20 内置模块。
- **Windows / macOS / Linux** 均已按路径与编码处理；测试覆盖 Windows。
- `verify` 默认只做密码学与内容校验，不执行任何命令；`--replay` 才会重放标记为 `replayable` 的命令。

## CI 集成

仓库内置了 PR 验证与发布锚定的工作流模板（[.github/workflows/pod.yml](.github/workflows/pod.yml)），完整说明见 [docs/CI.md](docs/CI.md)。核心原则：

- **提交**：manifests、approvals、approvers/registry.json、anchors、trust/rekor.json；
- **绝不提交**：`.pod/keys/`、`.pod/approvers/*.pem`、原始 events（可能含敏感预览）；
- PR 门禁：`pod verify <manifest> --require-approvals`；
- 发布门禁：`pod anchor latest --pin` + `pod witness sign latest --by <w>` + `pod verify latest --online --require-anchor --require-pinned-log --require-witness`；
- 锚定私钥以 `POD_ANCHOR_KEY` secret 注入，只用于发布作业。

## 验证状态（2026-12-12）

- `node test/pod.test.mjs`：**14/14 通过**（canonical、签名、seal/verify、篡改检测、重放、渲染、插件契约、RFC 6962 证明、Rekor 锚定 SET/checkpoint、多签审批、trust pinning、witness cosignature、CLI 端到端）。
- **DSH 插件已安装并实时采集**本工作区会话：`usage` / `tool_call` / `tool_result` / `turn_end` 记录持续写入 `.pod/events.jsonl`。
- `node scripts/verify-live-capture.mjs .pod/events.jsonl`：独立校验事件流结构、callId 配对、以及完整参数预览的 sha256 重算。
- 示例凭证 [`examples/demo/manifest.json`](examples/demo/manifest.json) 可离线 `pod verify`，篡改任一产物会得到 3 项失败并以退出码 1 结束。
- **Rekor 锚定已实测**：`.pod/anchors/` 中保存 staging 日志条目；SET、checkpoint 签名、RFC 6962 包含证明、在线回查全部通过；`pod verify --online --require-anchor` 可通过。
- **Rekor 日志公钥已固定**：`.pod/trust/rekor.json` 记录 staging 日志公钥；`pod verify --require-pinned-log` 可通过。
- **Witness 已实测**：两个独立见证人对 checkpoint 的 cosignature 满足 threshold=2。
- **多签已实测**：两名审批人（reviewer + maintainer）的签名链满足 threshold=2 策略。

## 目录结构

```
pod/
  schema/manifest.schema.json   # v0.1 JSON Schema
  src/
    cli.mjs                     # 命令入口
    render.mjs                  # 自包含 HTML 审查页
    core/                       # canonical / hash / keys / events / workspace / manifest
  plugin/                       # DSH Host bundle：会话证据采集
  examples/demo/                # 已签名、可验证的示例凭证
  test/                         # 单元 + 端到端 + 插件契约测试
  .github/workflows/pod.yml     # CI：测试 + 校验仓库内所有凭证
```

## 设计原则

1. **证明优先于日志。** 日志可以被选择性丢弃；凭证是内容寻址 + 签名的完整包。
2. **哈希优先于原文。** 默认只存哈希与有界预览，降低泄密面。
3. **独立可验证。** 公钥随凭证走，任何人不依赖签发平台即可验证。
4. **可重放才可采信。** 标了 `replayable` 的命令可以被第三方在干净环境重跑。
5. **最小依赖。** 零依赖，便于长期归档与审计。

## 路线图

- [x] Manifest v0.1 + JSON Schema
- [x] ed25519 签名 / 内容寻址 / 篡改检测
- [x] CLI：init / record / check / note / seal / verify / render / status / demo
- [x] 自包含 HTML 审查页
- [x] DSH Host 插件（会话事件采集）
- [x] 单元 + 端到端测试
- [x] GitHub Action 模板
- [x] Sigstore/Rekor 锚定（hashedrekord + SET + checkpoint + 包含证明校验）
- [x] 多签审批链（阈值 + 必需角色 + 防重排/防改策略）
- [x] Rekor 日志公钥 pinning（TOFU）+ CI PR/发布门禁模板
- [x] 独立 witness cosignature（checkpoint 二次签名 + 阈值）
- [ ] Sigstore TUF 信任根 / 日志公钥轮换 / 网络化 witness 服务
- [ ] 多签审批的团队身份治理 UI / SSO
- [ ] `pod verify --replay` 的更强隔离（容器/临时 git worktree）
- [ ] PoD 徽章与 Orca / OpenWorker / DSH 插件市场集成

## License

MIT
