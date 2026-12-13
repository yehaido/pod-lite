# Example: DSH plugin session capture

The Host-only DSH bundle lives in [`plugin/`](../../plugin/). It records tool
calls/results, token usage and turn endings into the session workspace, so a
receipt can include evidence the agent did not have to remember to record.

## Install

In DSH: **Plugins → Add plugin → select the local `plugin/` directory**. The row
is inserted by [`plugin/cordis.patch.yml`](../../plugin/cordis.patch.yml) with
this default config:

```yaml
- insert:
    - id: pod-lite-events
      name: pod-lite-dsh-events
      config:
        enabled: true
        dir: .pod
        maxPreviewBytes: 2048
```

- `enabled: false` disables capture entirely.
- `dir` changes the state directory name under the session workspace.
- `maxPreviewBytes` caps stored previews (hashes are always over the full
  argument string; previews may be truncated).

## Capture → seal → verify

```bash
# In the repository/worktree you want a receipt for:
pod-lite init --title "Implement retry policy" --agent dsh --harness dsh --model deepseek-flash
# ... let the agent work; the plugin appends to .pod/events.jsonl ...
pod-lite check --name "tests" -- npm test
pod-lite seal --artifact src --artifact README.md
pod-lite verify latest --replay
pod-lite render latest
```

The manifest stores `tools` entries paired by `callId`. If the plugin was
installed or reloaded while a tool call was in flight, the result may appear as
an orphan result; `scripts/verify-live-capture.mjs` reports those as capture
gaps rather than failing the evidence log. Treat orphan results as a coverage
gap when reviewing a receipt.

## Privacy checklist

- `.pod/events.jsonl` may contain tokens, paths and customer text in previews;
  keep it out of version control (`.gitignore` templates are in the repository).
- Set `maxPreviewBytes: 0` for hashes-only capture on sensitive repositories.
- Disable the plugin on repositories where raw session evidence must not be
  stored on disk at all.
- Never commit `.pod/keys/`, approver keys or witness keys.

## Validate a real capture log

```bash
node pod-lite/scripts/verify-live-capture.mjs .pod/events.jsonl
# or, from the PoD-lite repository:
POD_LIVE_EVENTS_FILE=/path/to/.pod/events.jsonl npm run test:live
```
