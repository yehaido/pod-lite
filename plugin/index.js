/**
 * PoD-lite session evidence capture (DSH Host bundle).
 *
 * Subscribes to the post-commit `session/event` feed and appends one bounded,
 * hash-first JSONL record per relevant event to `<session cwd>/.pod/events.jsonl`.
 * The `pod` CLI reads that file as the raw evidence behind a PoD delivery
 * receipt.
 *
 * Safety rules:
 * - capture must never disturb a session, so the listener and every write
 *   failure are contained and reported, never thrown;
 * - appends are queued per file so concurrent sessions in one workspace cannot
 *   interleave partial lines;
 * - raw tool payloads are hashed, never persisted in full, because they often
 *   contain secrets.
 */
import { appendFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'

const RECORD_VERSION = 1
const DEFAULT_DIR = '.pod'
const DEFAULT_MAX_PREVIEW_BYTES = 2048
const MAX_PREVIEW_BYTES_LIMIT = 1024 * 1024
const MAX_TRACKED_CALLS = 256
const MAX_TRACKED_SESSIONS = 64

/**
 * @param {any} ctx Plugin context.
 * @param {{ enabled?: boolean, dir?: string, maxPreviewBytes?: number }} [config]
 */
export function apply(ctx, config = {}) {
  const options = config && typeof config === 'object' ? config : {}
  if (options.enabled === false) return

  const dir = typeof options.dir === 'string' && options.dir.trim() !== '' ? options.dir : DEFAULT_DIR
  const maxPreviewBytes = normalizeMaxPreviewBytes(options.maxPreviewBytes)

  /** sessionId -> (callId -> tool name), bounded; `tool/result` names its tool from here. */
  const toolNamesBySession = new Map()
  /** events.jsonl path -> tail promise, serializing appends per file. */
  const writeQueues = new Map()

  const report = (error) => {
    try {
      const message =
        error && typeof error === 'object' && typeof error.message === 'string'
          ? error.message
          : String(error)
      const logger = ctx && ctx.logger
      if (logger && typeof logger.warn === 'function') logger.warn(`[pod-lite-events] ${message}`)
      else if (typeof logger === 'function') logger(`[pod-lite-events] ${message}`)
    } catch {
      // Reporting an error must not become a new error.
    }
  }

  const enqueueWrite = (filePath, line) => {
    const run = () =>
      mkdir(dirname(filePath), { recursive: true }).then(() => appendFile(filePath, line, 'utf8'))
    const previous = writeQueues.get(filePath) || Promise.resolve()
    const next = previous.then(run, run).catch(report)
    writeQueues.set(filePath, next)
    const settle = () => {
      if (writeQueues.get(filePath) === next) writeQueues.delete(filePath)
    }
    next.then(settle, settle)
  }

  const onSessionEvent = (session, event) => {
    try {
      const record = buildRecord(session, event, { maxPreviewBytes, toolNamesBySession })
      if (!record) return
      enqueueWrite(join(record.workspace, dir, 'events.jsonl'), `${JSON.stringify(record)}\n`)
    } catch (error) {
      report(error)
    }
  }

  ctx.effect(() => ctx.on('session/event', onSessionEvent))
}

/**
 * Map one session event to one JSONL record, or null when it is not evidence we
 * capture or the session has no workspace directory.
 */
function buildRecord(session, event, state) {
  if (!session || typeof session !== 'object' || !event || typeof event !== 'object') return null
  const type = event.type
  if (
    type !== 'tool/call' &&
    type !== 'tool/result' &&
    type !== 'assistant/message' &&
    type !== 'turn/end'
  ) {
    return null
  }
  const workspace = session.header && typeof session.header.cwd === 'string' ? session.header.cwd : ''
  if (!workspace) return null

  const sessionId = toText(session.id)
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const common = {
    v: RECORD_VERSION,
    ts: toFiniteNumber(event.time, Date.now()),
    sessionId,
    seq: toInteger(event.seq, 0),
  }

  if (type === 'tool/call') {
    const callId = toText(data.callId)
    const tool = toText(data.name) || 'unknown'
    const args = typeof data.arguments === 'string' ? data.arguments : ''
    const argsTruncated = Buffer.byteLength(args, 'utf8') > state.maxPreviewBytes
    rememberToolCall(state, sessionId, callId, tool)
    return {
      v: common.v,
      kind: 'tool_call',
      ts: common.ts,
      sessionId,
      seq: common.seq,
      tool,
      callId,
      argsSha256: sha256Text(args),
      argsTruncated,
      argsPreview: truncateUtf8(args, state.maxPreviewBytes),
      workspace,
    }
  }

  if (type === 'tool/result') {
    const message = data.message && typeof data.message === 'object' ? data.message : {}
    const source = message.source && typeof message.source === 'object' ? message.source : {}
    const callId = toText(message.toolCallId) || toText(source.callId)
    const tool = takeToolCall(state, sessionId, callId) || 'unknown'
    const content = message.content === undefined ? [] : message.content
    const preview = firstTextBlock(content)
    return {
      v: common.v,
      kind: 'tool_result',
      ts: common.ts,
      sessionId,
      seq: common.seq,
      tool,
      callId,
      isError: message.isError === true || data.error !== undefined,
      outputSha256: sha256Text(canonicalJson(content)),
      outputTruncated: Buffer.byteLength(preview, 'utf8') > state.maxPreviewBytes,
      outputPreview: truncateUtf8(preview, state.maxPreviewBytes),
      workspace,
    }
  }

  if (type === 'assistant/message') {
    const usage = data.usage && typeof data.usage === 'object' ? data.usage : null
    if (!usage) return null
    const message = data.message && typeof data.message === 'object' ? data.message : {}
    const source = message.source && typeof message.source === 'object' ? message.source : {}
    const context = requestContextOf(session)
    return {
      v: common.v,
      kind: 'usage',
      ts: common.ts,
      sessionId,
      seq: common.seq,
      turn: toInteger(data.turn, 0),
      step: toInteger(data.step, 0),
      inputTokens: toTokenCount(usage.inputTokens),
      outputTokens: toTokenCount(usage.outputTokens),
      provider: toText(source.provider) || context.provider || 'unknown',
      model: toText(source.model) || context.model || 'unknown',
      workspace,
    }
  }

  const reason = data.reason
  const reasonKind =
    reason && typeof reason === 'object' && typeof reason.kind === 'string'
      ? reason.kind
      : typeof reason === 'string'
        ? reason
        : 'unknown'
  return {
    v: common.v,
    kind: 'turn_end',
    ts: common.ts,
    sessionId,
    seq: common.seq,
    turn: toInteger(data.turn, 0),
    reason: reasonKind,
    workspace,
  }
}

function rememberToolCall(state, sessionId, callId, tool) {
  if (!callId) return
  let map = state.toolNamesBySession.get(sessionId)
  if (!map) {
    map = new Map()
    state.toolNamesBySession.set(sessionId, map)
  }
  map.set(callId, tool)
  if (map.size > MAX_TRACKED_CALLS) {
    const oldest = map.keys().next()
    if (!oldest.done) map.delete(oldest.value)
  }
  if (state.toolNamesBySession.size > MAX_TRACKED_SESSIONS) {
    const oldestSession = state.toolNamesBySession.keys().next()
    if (!oldestSession.done) state.toolNamesBySession.delete(oldestSession.value)
  }
}

function takeToolCall(state, sessionId, callId) {
  const map = state.toolNamesBySession.get(sessionId)
  if (!map || !callId) return ''
  const tool = map.get(callId) || ''
  map.delete(callId)
  if (map.size === 0) state.toolNamesBySession.delete(sessionId)
  return tool
}

function requestContextOf(session) {
  try {
    const context = typeof session.requestContext === 'function' ? session.requestContext() : undefined
    if (context && typeof context === 'object') {
      return { provider: toText(context.provider), model: toText(context.model) }
    }
  } catch {
    // The request context is only a fallback; a throw here must not lose the event.
  }
  return { provider: '', model: '' }
}

/**
 * Deterministic JSON with recursively sorted object keys, mirroring the `pod`
 * CLI's canonicalisation so a later audit can re-hash the same content.
 */
function canonicalJson(value) {
  return JSON.stringify(normalizeForHash(value))
}

function normalizeForHash(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(normalizeForHash)
  if (value instanceof Date) return value.toISOString()
  const out = {}
  for (const key of Object.keys(value).sort()) {
    const member = value[key]
    if (member === undefined || typeof member === 'function') continue
    out[key] = normalizeForHash(member)
  }
  return out
}

function firstTextBlock(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      return block.text
    }
  }
  return ''
}

function sha256Text(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
}

/** Truncate to at most `maxBytes` UTF-8 bytes without splitting a code point. */
function truncateUtf8(text, maxBytes) {
  if (typeof text !== 'string' || text.length === 0) return ''
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return ''
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text
  let bytes = 0
  let end = 0
  for (const character of text) {
    const size = Buffer.byteLength(character, 'utf8')
    if (bytes + size > maxBytes) break
    bytes += size
    end += character.length
  }
  return text.slice(0, end)
}

function normalizeMaxPreviewBytes(value) {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_MAX_PREVIEW_BYTES
  return Math.min(Math.floor(parsed), MAX_PREVIEW_BYTES_LIMIT)
}

function toText(value) {
  return typeof value === 'string' ? value : ''
}

function toFiniteNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function toInteger(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
}

function toTokenCount(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0
}
