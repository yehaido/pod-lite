# PoD session evidence log

A Host-only DSH bundle that records the raw evidence behind a PoD (Proof of
Delivery) receipt. It listens to DSH's post-commit `session/event` feed and
appends one JSON object per line to `<workspace>/.pod/events.jsonl` — no model
request, no tool registration, no prompt-driven behaviour.

## What is recorded

| kind | source event | payload |
| --- | --- | --- |
| `tool_call` | `tool/call` | `tool`, `callId`, `argsSha256`, `argsTruncated`, `argsPreview` |
| `tool_result` | `tool/result` | `tool`, `callId`, `isError`, `outputSha256`, `outputTruncated`, `outputPreview` |
| `usage` | `assistant/message` with token usage | `turn`, `step`, `inputTokens`, `outputTokens`, `provider`, `model` |
| `turn_end` | `turn/end` | `turn`, `reason` |

Every record also carries `v` (record format version, currently `1`), `ts`,
`sessionId`, `seq`, and `workspace`. `tool_call` hashes the raw argument string;
`tool_result` hashes the canonical JSON of the tool result content blocks. Only a
preview of at most `maxPreviewBytes` (2048 by default) bytes is stored, so an
auditor can re-hash captured data and compare identifiers without the log holding
full payloads.

Sessions are keyed by `sessionId`, so several sessions that share one workspace
append to the same file. A session without `header.cwd` is skipped, and events
outside the four kinds above are ignored.

## Configuration

The bundle patch inserts the row `pod-lite-events` with
`{ enabled: true, dir: ".pod" }`:

- `enabled` — set to `false` to stop capture entirely.
- `dir` — directory name under the session workspace (default `.pod`).
- `maxPreviewBytes` — maximum preview bytes per record (default 2048, capped at
  1 MiB); `0` stores hashes only.

## Usage

Install the bundle, then run sessions in the workspace you want evidence for.
The `pod` CLI in this repository reads `.pod/events.jsonl` when it seals and
verifies a receipt, so keep the file beside the workspace it describes.

The log is append-only. Removing `.pod/events.jsonl` discards the evidence, and a
receipt can then no longer be verified against it.

## Limitations

- Capture is best-effort: listener and I/O failures are contained and never fail
  a session, so a full disk or a permission error can silently drop evidence.
- Only the four event kinds above are recorded; shell output, network activity,
  and file contents are not captured directly.
- The plugin does not seal anything. Tamper evidence comes only from the digest
  chain and signatures that the `pod` CLI produces from this log.
- The log is plain local JSONL: it is neither encrypted nor access-controlled.

## Privacy

Tool arguments and tool result previews can contain secrets, credentials, or
personal data. Previews are truncated, but they are stored in clear text. Keep
`.pod/` out of version control and out of shared archives; the repository's
`.gitignore` already excludes `.pod/events.jsonl`.
