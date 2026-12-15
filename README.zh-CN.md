# PoD-lite — 给 Agent 交付的"交付凭证"

**为每一次 Agent 任务生成可验证、不可篡改的交付凭证。**

[![CI](https://github.com/yehaido/pod-lite/actions/workflows/pod.yml/badge.svg)](https://github.com/yehaido/pod-lite/actions/workflows/pod.yml)
[![CodeQL](https://github.com/yehaido/pod-lite/actions/workflows/codeql.yml/badge.svg)](https://github.com/yehaido/pod-lite/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/yehaido/pod-lite?display_name=tag&sort=semver)](https://github.com/yehaido/pod-lite/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Agent 说"任务完成"的时候，到底交付了什么？跑过哪些命令、在什么环境、测试证据在哪、谁批准了不可逆操作？PoD-lite 把这些证据封存进一份已签名 manifest，生成自包含 HTML 审查页，并可以：
- 把凭证哈希锚定到 Sigstore Rekor 透明日志；
- 要求多签审批（阈值 + 必需角色）；
- 要求独立见证人（witness）对 Rekor checkpoint 做二次签名。

> 定位：**Agent 交付的 SLSA provenance**——不只是日志，而是"证明"。

**语言：** [English](README.md) · 简体中文

**深入阅读：** [架构](docs/ARCHITECTURE.md) ·
[威胁模型](docs/THREAT-MODEL.md) · [Manifest 规范](docs/MANIFEST.md) ·
[API 参考](docs/API.md) · [CI 指南](docs/CI.md) · [发布清单](docs/RELEASE.md) ·
[信任根](docs/TRUST-ROOT.md) · [FAQ](docs/FAQ.md) · [对比](docs/COMPARISON.md) · [RFC](docs/rfcs/README.md)

## 它证明什么 / 不证明什么

**可机械验证：**
- 封存后凭证未被篡改（内容寻址 id + ed25519 签名）；
- 每个产物就是所列字节（逐文件 sha256）；
- 哪些命令被执行、退出码、耗时、stdout/stderr 哈希；
- 哪些检查通过/失败、谁批准了什么；
- 可选：Rekor 中存在该 manifest 哈希的公开条目，且 SET、checkpoint 签名、Merkle 包含证明、固定日志公钥全部通过；
- 可选：独立 witness 对同一 checkpoint 的 cosignature 满足阈值；多签策略满足；
- 标记为 `replayable` 的命令可以重放比对。

**不证明：**
- 代码质量、安全性、业务正确性；
- 签名者一定是人类（签名只绑定密钥）；
- 未列入 artifacts 的文件没被改过；
- 测试覆盖了所有风险。凭证是审查的**起点**，不是终点。

## 安装（GitHub 源码分发）

PoD-lite 目前是 pre-npm 的源码分发，要求 Node **>= 20**，**零运行时依赖**。

```bash
git clone https://github.com/yehaido/pod-lite.git
cd pod-lite
npm test                        # 22 项测试，全程离线
npm run test:coverage           # Node 22 覆盖率报告
POD_LIVE_REKOR=1 npm run test:live   # 可选：真实 Rekor staging 测试
node src/cli.mjs demo           # 端到端示例凭证 + 审查页
npm link                        # 可选：把 `pod-lite` 安装到 PATH
```

> 包目前故意保留 `private: true`（GitHub 发布阶段）。CLI 命名为 `pod-lite`
> 而不是 `pod`，避免与 CocoaPods 的 `pod` 命令及 npm 上已有的 `pod` 包冲突。
> npm 发布是后续决策，见 CONTRIBUTING.md 与 docs/CI.md。

## 30 秒体验

```bash
pod-lite init --title "修复支付回调幂等" --agent claude-code --model opus
pod-lite check --name "unit tests" -- npm test
pod-lite record --replayable -- node scripts/smoke.mjs
pod-lite note --kind approval --action "允许合并" --by alice --scope merge
pod-lite seal --artifact src --artifact README.md
pod-lite verify latest --replay
pod-lite render latest                 # 自包含 HTML 审查页
```

没有 `npm link` 时，把 `pod-lite` 换成 `node src/cli.mjs`。

### 命令

| 命令 | 作用 |
| --- | --- |
| `pod-lite init` | 初始化 `.pod/`（配置 + ed25519 密钥） |
| `pod-lite record -- <cmd>` | 执行并记录命令（哈希 + 有界预览） |
| `pod-lite check --name <n> -- <cmd>` | 把命令记录为通过/失败检查 |
| `pod-lite note --kind approval ...` | 记录人类审批事件 |
| `pod-lite seal [--artifact <p>]...` | 构建并签名 manifest |
| `pod-lite verify [latest\|<file>] [--replay] [--strict]` | 校验签名/id/产物哈希，可选重放 |
| `pod-lite render [latest\|<file>] [--lang en\|zh]` | 生成审查页 |
| `pod-lite anchor [--staging\|--url <rekor>] [--pin]` | 把 manifest 哈希提交 Rekor |
| `pod-lite anchor-verify [--online]` | 校验 Rekor 条目、SET、checkpoint、包含证明 |
| `pod-lite trust pin/show` | 固定/查看信任的 Rekor 日志公钥（v0.1 兼容） |
| `pod-lite trust fingerprint/bootstrap/update/info` | 管理签名信任元数据（v0.2+） |
| `pod-lite witness keygen/sign/verify` | 独立 checkpoint cosignature |
| `pod-lite keygen/approve/approvals` | 多签审批链 |
| `pod-lite status/schema/demo` | 状态、schema 路径、示例 |

## Manifest v0.1

详见 [`schema/manifest.schema.json`](schema/manifest.schema.json) 与
[`docs/MANIFEST.md`](docs/MANIFEST.md)。14 个必填字段覆盖：任务、Agent、工作区、
变更集、命令、工具证据（可选插件采集）、产物、检查、审批、成本、环境与 ed25519 签名者。

`id` 是 canonical 无签名 payload 的 sha256；签名覆盖同一 payload。改一个字节，
id 与签名同时失效。

## DSH 插件：自动采集会话证据

[`plugin/`](plugin/) 是 DSH Host-only bundle（`engines.dsh: ^0.3.0-rc.1`），
把工具调用/结果（哈希 + 有界预览）、token 用量、回合结束写入
`<workspace>/.pod/events.jsonl`，供 `pod-lite seal` 直接消费。

安装：DSH → **Plugins** → **Add plugin** → 选择本地 `plugin/` 目录。
隐私：原始 payload 只存哈希与预览；工具参数预览仍可能含敏感文本，请把
`.pod/` 排除出版本控制（仓库 `.gitignore` 已给模板）。

## Sigstore / Rekor 锚定

`pod-lite anchor` 提交 Rekor `hashedrekord` 条目：独立的 ECDSA P-256 anchor key
对 manifest 文件字节签名，Rekor 返回公开、带时间戳的条目。验证覆盖条目摘要、
条目公钥、日志公钥绑定、**SET**、**checkpoint 签名**、**RFC 6962 包含证明**，
以及可选的在线回查。

```bash
pod-lite anchor latest --staging          # 测试用 staging 日志
pod-lite anchor latest --pin              # 默认生产日志；同时固定日志公钥
pod-lite anchor-verify latest --online
pod-lite verify latest --online --require-anchor --require-pinned-log
```

锚定记录在 `.pod/anchors/`。v0.1 使用 `.pod/trust/rekor.json` 固定日志公钥；v0.2 增加
`trust/` 下签名的 root/targets/snapshot/timestamp 元数据。clean checkout 可用发布过的
root fingerprint bootstrap，然后 `--require-trust-root` 校验日志 pin、registry 哈希与
防回滚版本。自 v0.2.1 起 release 凭证锚定到 production Rekor（`rekor.sigstore.dev`）；
本地 witness cosignature 已可用。

## 多签审批与独立见证

```bash
pod-lite init --threshold 2 --roles reviewer,maintainer --require-role maintainer
pod-lite keygen --name alice --role reviewer
pod-lite keygen --name bob --role maintainer
pod-lite approve latest --by alice --action "review passed" --scope merge
pod-lite approve latest --by bob --action "approve merge" --scope merge
pod-lite verify latest --require-approvals

pod-lite witness keygen --name w1 --role witness
pod-lite witness sign latest --by w1
pod-lite verify latest --require-witness --witness-threshold 1
```

审批 payload 绑定 manifest 哈希、链序号、上一条签名与策略哈希，因此不能重排、
移植到别的凭证或偷偷降低阈值。witness 对 Rekor checkpoint 二次签名，防止单一
日志对不同观察者展示不同树头。

## CI

见 [`docs/CI.md`](docs/CI.md)：PR 门禁、发布锚定、密钥处理与加固清单。仓库内置
workflow 会校验已提交凭证、跑 Node 矩阵，并提供由 `POD_ANCHOR_KEY` /
`POD_WITNESS_KEY` secrets 保护的锚定/见证作业。

Tag 是发布边界：[`release.yml`](.github/workflows/release.yml) 会校验 tag 与
`package.json` 版本一致、跑 lint/测试、在存在 release 凭证时做完整校验、创建
GitHub Release，并把已提交的证明文件作为附件上传。打 tag 前先运行
`npm run release:prepare -- --owner <github-org-or-user> --contact <url>` 和
`npm run release:check`；owner 占位符未替换时 release check 会失败。
示例见 [`examples/`](examples/)：GitHub Actions PR 门禁与 DSH 插件采集。

## 安全与隐私

- 永远不要提交 `.pod/keys/`、`.pod/approvers/*.pem`、`.pod/witnesses/*.pem`；
- 原始证据预览可能含敏感文本，`.pod/events.jsonl` 不应入库；
- 漏洞报告见 [`SECURITY.md`](SECURITY.md)，不要公开 issue；
- 本项目不是正式安全审计：请固定日志公钥、使用独立 witness，并阅读 release notes 的威胁边界。

## 仓库结构

```
src/                 CLI、渲染器、核心模块（canonical/hash/keys/manifest/rekor/trust/witness/approvals）
schema/              manifest v0.1 与 trust 元数据 JSON Schema
trust/               签名的 root/targets/snapshot/timestamp 元数据（v0.2+）
plugin/              DSH Host bundle（会话证据采集）
examples/demo/       已签名示例凭证 + 审查页
scripts/             语法检查与 DSH 实时采集校验
test/                单元 + 端到端测试（22 项，离线）
docs/                架构、威胁模型、manifest 规范、信任根、CI、i18n
.github/             workflows、issue/PR 模板、CODEOWNERS、dependabot
```

## 验证状态

- `npm test`：**22 项通过**（canonical、签名、seal/verify、篡改检测、重放、渲染、
  DSH 插件契约、RFC 6962 证明、Rekor SET/checkpoint、审批链、trust pinning、
  witness 阈值、trust 元数据签名/轮换/防回滚、公共 API 形状、CLI）。
- 公共 API 稳定性与示例见 [`docs/API.md`](docs/API.md)；producer 辅助函数在
  `pod-lite/experimental`。
- 示例凭证可离线验证：`node src/cli.mjs verify manifest.json --dir examples/demo`。
- 从 v0.1.6 起，仓库会在 `.pod/` 下提交自己的 repo-root release 凭证；release
  workflow 会校验它并附带证明文件。
- Rekor staging 锚定已端到端跑通：SET、checkpoint、包含证明、固定日志公钥与
  两个 witness cosignature。
- 当前引用凭证是开发产物；面向 release 的改动后会重新封存。凭证文件可提交，
  密钥永远不提交。

## License

MIT — 见 [`LICENSE`](LICENSE)。文中 "Sigstore" / "Rekor" 仅作描述性使用，
本项目与 Sigstore 官方无隶属关系。
