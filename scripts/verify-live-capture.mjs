#!/usr/bin/env node
/**
 * Validate the live DSH plugin capture log.
 *
 * This is deliberately independent from the plugin's own code: it re-reads the
 * append-only JSONL, enforces the v1 record contract, pairs tool calls with
 * results by callId, and re-hashes every complete argument preview with the
 * same canonical hashing helpers the CLI uses. A non-zero exit means the raw
 * evidence cannot be trusted as the basis of a PoD receipt.
 *
 * Usage: node pod/scripts/verify-live-capture.mjs [.pod/events.jsonl]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sha256Text } from '../src/core/hash.mjs';

const file = path.resolve(process.argv[2] ?? '.pod/events.jsonl');
const text = readFileSync(file, 'utf8');
const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');

const errors = [];
const counts = {};
const calls = new Map();
const results = new Map();
let tokensIn = 0;
let tokensOut = 0;
let usageRecords = 0;
let verifiedArgs = 0;
let completeArgs = 0;
let truncatedArgs = 0;
let legacyVerifiedArgs = 0;
let legacySkippedArgs = 0;
let pairedResults = 0;
let orphanResults = 0;

const isHex64 = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

lines.forEach((line, index) => {
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    errors.push(`line ${index + 1}: not JSON`);
    return;
  }
  if (!record || typeof record !== 'object' || typeof record.kind !== 'string') {
    errors.push(`line ${index + 1}: missing kind`);
    return;
  }
  counts[record.kind] = (counts[record.kind] ?? 0) + 1;

  // CLI-produced evidence is out of scope here; the plugin writes the four
  // kinds below and must carry the shared envelope fields.
  if (!['tool_call', 'tool_result', 'usage', 'turn_end'].includes(record.kind)) return;

  if (record.v !== 1) errors.push(`line ${index + 1}: unexpected record version ${JSON.stringify(record.v)}`);
  if (typeof record.sessionId !== 'string' || record.sessionId.length === 0) {
    errors.push(`line ${index + 1}: missing sessionId`);
  }
  if (typeof record.workspace !== 'string' || record.workspace.length === 0) {
    errors.push(`line ${index + 1}: missing workspace`);
  }
  if (!Number.isFinite(record.ts)) errors.push(`line ${index + 1}: missing ts`);

  if (record.kind === 'tool_call') {
    if (typeof record.tool !== 'string' || record.tool.length === 0) {
      errors.push(`line ${index + 1}: tool_call missing tool`);
    }
    if (typeof record.callId !== 'string' || record.callId.length === 0) {
      errors.push(`line ${index + 1}: tool_call missing callId`);
    }
    if (!isHex64(record.argsSha256)) {
      errors.push(`line ${index + 1}: tool_call missing argsSha256`);
    }
    if (typeof record.argsPreview !== 'string') {
      errors.push(`line ${index + 1}: tool_call missing argsPreview`);
    }
    // Only an explicitly complete preview can be re-hashed; a truncated
    // preview has no defined relationship to the full-argument digest.
    if (record.argsTruncated === false) {
      completeArgs += 1;
      if (sha256Text(record.argsPreview) === record.argsSha256) verifiedArgs += 1;
      else errors.push(`line ${index + 1}: argsSha256 does not match complete argsPreview`);
    } else if (record.argsTruncated === true) {
      truncatedArgs += 1;
    } else {
      // Records written before argsTruncated existed: a preview that is short
      // enough AND parses as JSON is complete enough to re-hash; a cut JSON
      // string is not.
      let parsesAsJson = false;
      try {
        JSON.parse(record.argsPreview);
        parsesAsJson = true;
      } catch {
        parsesAsJson = false;
      }
      if (parsesAsJson && Buffer.byteLength(record.argsPreview, 'utf8') < 2048) {
        completeArgs += 1;
        if (sha256Text(record.argsPreview) === record.argsSha256) {
          verifiedArgs += 1;
          legacyVerifiedArgs += 1;
        } else {
          errors.push(`line ${index + 1}: argsSha256 does not match complete argsPreview`);
        }
      } else {
        legacySkippedArgs += 1;
      }
    }
    if (record.callId) calls.set(record.callId, record);
  }

  if (record.kind === 'tool_result') {
    if (typeof record.callId !== 'string' || record.callId.length === 0) {
      errors.push(`line ${index + 1}: tool_result missing callId`);
    }
    if (!isHex64(record.outputSha256)) {
      errors.push(`line ${index + 1}: tool_result missing outputSha256`);
    }
    if (typeof record.isError !== 'boolean') {
      errors.push(`line ${index + 1}: tool_result missing isError`);
    }
    if (typeof record.callId === 'string') {
      if (!calls.has(record.callId)) {
        // A result without a recorded call is a capture gap, not corrupt
        // evidence: the plugin may have been installed or reloaded while a
        // call was in flight. Keep the result, report the gap as a warning.
        orphanResults += 1;
      } else {
        pairedResults += 1;
      }
      results.set(record.callId, record);
    }
  }

  if (record.kind === 'usage') {
    usageRecords += 1;
    if (!Number.isInteger(record.inputTokens) || record.inputTokens < 0) {
      errors.push(`line ${index + 1}: usage inputTokens is not a non-negative integer`);
    }
    if (!Number.isInteger(record.outputTokens) || record.outputTokens < 0) {
      errors.push(`line ${index + 1}: usage outputTokens is not a non-negative integer`);
    }
    tokensIn += record.inputTokens ?? 0;
    tokensOut += record.outputTokens ?? 0;
  }

  if (record.kind === 'turn_end' && typeof record.reason !== 'string') {
    errors.push(`line ${index + 1}: turn_end missing reason`);
  }
});

const unpairedCalls = [...calls.keys()].filter((callId) => !results.has(callId));

if (counts.tool_call === undefined || counts.tool_call === 0) errors.push('no tool_call records captured');
if (counts.tool_result === undefined || counts.tool_result === 0) errors.push('no tool_result records captured');
if (counts.usage === undefined || counts.usage === 0) errors.push('no usage records captured');

const summary = {
  ok: errors.length === 0,
  file,
  totalRecords: lines.length,
  pluginRecords: (counts.tool_call ?? 0) + (counts.tool_result ?? 0) + (counts.usage ?? 0) + (counts.turn_end ?? 0),
  counts,
  tokens: { input: tokensIn, output: tokensOut, usageRecords },
  pairing: {
    toolCalls: counts.tool_call ?? 0,
    toolResults: counts.tool_result ?? 0,
    pairedResults,
    orphanResults,
    unpairedCalls: unpairedCalls.length,
  },
  hashes: {
    completeArgs,
    recomputedArgHashes: verifiedArgs,
    truncatedArgs,
    legacyVerifiedArgs,
    legacySkippedArgs,
  },
  errors,
};

process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
process.exitCode = summary.ok ? 0 : 1;
