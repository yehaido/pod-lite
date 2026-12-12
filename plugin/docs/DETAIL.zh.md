# PoD 会话证据日志

一个 Host-only 的 DSH 插件 bundle，用于记录 PoD（Proof of Delivery，交付凭证）
所需的原始证据。它监听 DSH 提交后的 `session/event` 事件流，把每个相关事件以
一行 JSON 追加写入 `<工作区>/.pod/events.jsonl`——不发起模型请求、不注册工具、
不做任何由提示词驱动的行为。

## 记录内容

| kind | 来源事件 | 字段 |
| --- | --- | --- |
| `tool_call` | `tool/call` | `tool`、`callId`、`argsSha256`、`argsTruncated`、`argsPreview` |
| `tool_result` | `tool/result` | `tool`、`callId`、`isError`、`outputSha256`、`outputTruncated`、`outputPreview` |
| `usage` | 带 token 用量的 `assistant/message` | `turn`、`step`、`inputTokens`、`outputTokens`、`provider`、`model` |
| `turn_end` | `turn/end` | `turn`、`reason` |

每条记录还带有 `v`（记录格式版本，当前为 `1`）、`ts`、`sessionId`、`seq` 与
`workspace`。`tool_call` 对原始参数字符串做哈希；`tool_result` 对工具结果内容块的
规范化 JSON 做哈希。日志只保留最多 `maxPreviewBytes`（默认 2048）字节的预览，
因此审计者可以重新哈希已采集的数据并比对标识，而日志本身不保存完整载荷。

记录以 `sessionId` 区分会话，因此同一工作区内的多个会话会追加到同一个文件。
缺少 `header.cwd` 的会话会被跳过，上面四种以外的事件会被忽略。

## 配置

bundle 的 patch 会插入插件行 `pod-lite-events`，配置为
`{ enabled: true, dir: ".pod" }`：

- `enabled` — 设为 `false` 即完全停止采集。
- `dir` — 会话工作区下的目录名（默认 `.pod`）。
- `maxPreviewBytes` — 每条记录的最大预览字节数（默认 2048，上限 1 MiB）；
  设为 `0` 时只保存哈希。

## 用法

安装 bundle 后，在需要留证的工作区中运行会话。本仓库的 `pod` CLI 在封装（seal）
与校验（verify）交付凭证时会读取 `.pod/events.jsonl`，因此请让该文件随对应工作区
一起保存。

日志为追加式文件。删除 `.pod/events.jsonl` 会丢弃证据，之后凭证将无法再与该日志
比对校验。

## 限制

- 采集是尽力而为的：监听器与写入错误都会被吞掉且不会导致会话失败，因此磁盘写满
  或权限错误会静默丢失证据。
- 只记录上述四种事件；shell 输出、网络活动与文件内容不会被直接采集。
- 插件本身不封装任何东西；防篡改能力仅来自 `pod` CLI 基于该日志生成的摘要链与
  签名。
- 日志是本地明文 JSONL，既不加密也没有访问控制。

## 隐私

工具参数与工具结果预览可能包含密钥、凭据或个人数据。预览虽被截断，但仍以明文
存储。请勿将 `.pod/` 纳入版本控制或共享归档；本仓库的 `.gitignore` 已排除
`.pod/events.jsonl`。
