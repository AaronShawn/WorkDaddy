'use strict';

/**
 * Shared normalization helpers for WorkBuddy / WorkDaddy usage indexing.
 *
 * Accounting semantics (OpenAI / WorkBuddy format):
 *   - input_tokens already includes cache_read_input_tokens.
 *   - totalProcessed = input + output + cacheWrite (never double-count cacheRead).
 *   - uncachedInput = max(0, input - min(cacheRead, input)).
 *   - hitRate = (sum(cacheRead) / sum(input)) * 100.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createHash } = crypto;

const TOKEN_FIELDS = Object.freeze({
  input: ['input_tokens', 'prompt_tokens', 'inputTokens', 'promptTokens'],
  output: ['output_tokens', 'completion_tokens', 'outputTokens', 'completionTokens'],
  cacheRead: ['cache_read_input_tokens', 'cache_read_tokens', 'cacheReadTokens', 'cached_tokens', 'cacheTokens'],
  cacheWrite: ['cache_write_input_tokens', 'cacheWriteInputTokens', 'cache_creation_input_tokens', 'cache_write_tokens', 'prompt_cache_write_tokens', 'cacheWriteTokens', 'cachedWriteTokens'],
});

const USAGE_FIELD_HINT = new RegExp(
  '"(?:' + Array.from(new Set(Object.values(TOKEN_FIELDS).flat())).join('|') + ')"\\s*:'
);
const USAGE_FIELD_STRINGS = Object.freeze(Array.from(new Set(Object.values(TOKEN_FIELDS).flat())));
const fastSha256 = typeof crypto.hash === 'function'
  ? (value) => crypto.hash('sha256', value, 'hex')
  : (value) => createHash('sha256').update(value).digest('hex');

const INDEX_VERSION = 1;

function numberField(value, fields) {
  for (const field of fields) {
    const number = Number(value && value[field]);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return 0;
}

function positiveNumberField(value, fields) {
  for (const field of fields) {
    const number = Number(value && value[field]);
    if (Number.isFinite(number) && number > 0) return number;
  }
  return 0;
}

function cacheReadField(value) {
  const flat = positiveNumberField(value, TOKEN_FIELDS.cacheRead);
  if (flat) return flat;
  const promptDetails = value && value.prompt_tokens_details;
  const promptCached = promptDetails && typeof promptDetails === 'object'
    ? positiveNumberField(promptDetails, ['cached_tokens'])
    : 0;
  if (promptCached) return promptCached;
  const inputDetails = value && value.inputTokensDetails;
  if (Array.isArray(inputDetails)) {
    for (const detail of inputDetails) {
      const cached = positiveNumberField(detail, ['cached_tokens']);
      if (cached) return cached;
    }
  }
  return 0;
}

function cacheWriteField(value) {
  return positiveNumberField(value, TOKEN_FIELDS.cacheWrite);
}

function tokenTotal(input, output, cacheWrite) {
  return (Number(input) || 0) + (Number(output) || 0) + (Number(cacheWrite) || 0);
}

function hitRate(cacheRead, input) {
  const inp = Number(input) || 0;
  if (inp <= 0) return 0;
  const cr = Math.min(Number(cacheRead) || 0, inp);
  return Math.round((cr / inp) * 1000) / 10;
}

function textOf(value) {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    for (const key of ['name', 'modelName', 'id', 'modelId', 'slug']) {
      if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
    }
  }
  return '';
}

function modelOf(record, usage) {
  return textOf(record && record.message && record.message.model)
    || textOf(record && record.providerData && (record.providerData.model || record.providerData.requestModelId))
    || textOf(record && record.model)
    || textOf(usage && usage.model)
    || '';
}

function requestIdOf(record) {
  const id = record && record.providerData && record.providerData.conversationRequestId;
  return typeof id === 'string' && /^[0-9a-f]{32}$/i.test(id) ? id.toLowerCase() : '';
}

function normalizeTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Convert Unix seconds to milliseconds when needed.
    return value < 1e12 && value > 1e9 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 && num > 1e9 ? Math.round(num * 1000) : Math.round(num);
    }
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  }
  return 0;
}

function localDayString(timestamp) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function findUsage(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return null;
  const hasIO = TOKEN_FIELDS.input.some((field) => value[field] !== undefined)
    || TOKEN_FIELDS.output.some((field) => value[field] !== undefined);
  if (hasIO) return value;
  for (const child of Object.values(value)) {
    const found = findUsage(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function parseSubagentInfo(relativePath) {
  const norm = String(relativePath || '').replace(/\\/g, '/');
  const match = norm.match(/(?:^|\/)([^/]+)\/subagents\/[^/]+\.jsonl$/i);
  if (match) return { isSubagent: true, parentSessionId: match[1] };
  if (/(?:^|\/)subagents\//i.test(norm)) return { isSubagent: true, parentSessionId: '' };
  return { isSubagent: false, parentSessionId: '' };
}

function accountHintOf(record) {
  const candidates = [
    record && record.userId,
    record && record.user_id,
    record && record.accountId,
    record && record.account_id,
    record && record.providerData && record.providerData.userId,
    record && record.providerData && record.providerData.user_id,
    record && record.providerData && record.providerData.accountId,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

function mayContainUsage(value) {
  const isText = typeof value === 'string';
  if (!isText && !Buffer.isBuffer(value)) return false;
  if (value.indexOf('"usage"') !== -1) return true;
  for (let i = 0; i < USAGE_FIELD_STRINGS.length; i++) {
    if (value.indexOf(USAGE_FIELD_STRINGS[i]) !== -1) return true;
  }
  return false;
}

function trimJsonLine(value) {
  const raw = Buffer.isBuffer(value) ? value.toString('utf8') : String(value || '');
  let start = 0;
  while (start < raw.length && raw.charCodeAt(start) <= 32) start++;
  if (start >= raw.length || raw.charCodeAt(start) !== 123) return '';
  let end = raw.length;
  while (end > start && raw.charCodeAt(end - 1) <= 32) end--;
  return start === 0 && end === raw.length ? raw : raw.slice(start, end);
}

function extractCallFromLine(rawLine, meta = {}) {
  if (!mayContainUsage(rawLine)) return { status: 'skip' };
  const line = trimJsonLine(rawLine);
  if (!line) return { status: 'skip' };

  let record;
  try {
    record = JSON.parse(line);
  } catch (_) {
    return { status: 'bad_json' };
  }
  if (!record || typeof record !== 'object' || record.isSnapshotUpdate) return { status: 'skip' };

  const usage = (record.message && record.message.usage)
    || (record.providerData && record.providerData.usage)
    || record.usage
    || (record.providerData && record.providerData.rawUsage)
    || findUsage(record);
  if (!usage || typeof usage !== 'object') return { status: 'skip' };

  const input = numberField(usage, TOKEN_FIELDS.input);
  const output = numberField(usage, TOKEN_FIELDS.output);
  const cacheRead = cacheReadField(usage);
  const cacheWrite = cacheWriteField(usage);
  if (!(input || output || cacheWrite)) return { status: 'skip' };

  const digest = fastSha256(line);
  const timestamp = normalizeTimestamp(
    record.timestamp
    || record.created_at
    || record.createdAt
    || (record.message && (record.message.timestamp || record.message.created_at))
  );
  const day = localDayString(timestamp);
  const cacheOverInput = cacheRead > input ? 1 : 0;

  return {
    status: 'call',
    digest,
    sessionId: meta.sessionId || '',
    isSubagent: meta.isSubagent ? 1 : 0,
    parentSessionId: meta.parentSessionId || '',
    requestId: requestIdOf(record),
    model: modelOf(record, usage),
    accountHint: accountHintOf(record),
    timestamp,
    day,
    input,
    output,
    cacheRead,
    cacheWrite,
    cacheOverInput,
  };
}

function sessionRoot(dataRoot) {
  const projects = path.join(dataRoot, 'projects');
  try {
    if (fs.statSync(projects).isDirectory()) return projects;
  } catch (_) {}
  return dataRoot;
}

function walkJsonlFiles(root, maxFiles = 50000) {
  const out = [];
  const stack = [root];
  while (stack.length && out.length < maxFiles) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          const stat = fs.statSync(full);
          out.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs });
        } catch (_) {}
      }
      if (out.length >= maxFiles) break;
    }
  }
  return out;
}

function computeHeadHash(filePath, byteLen = 256) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(byteLen);
    const n = fs.readSync(fd, buf, 0, byteLen, 0);
    return createHash('sha256').update(buf.subarray(0, n)).digest('hex').slice(0, 16);
  } catch (_) {
    return '';
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }
}

function computeWindowHash(filePath, endOffset, windowLen = 4096) {
  const end = Number(endOffset) || 0;
  if (end <= 0) return '';
  const start = Math.max(0, end - windowLen);
  const len = end - start;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    return createHash('sha256').update(buf.subarray(0, n)).digest('hex').slice(0, 16);
  } catch (_) {
    return '';
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }
}

module.exports = {
  INDEX_VERSION,
  TOKEN_FIELDS,
  USAGE_FIELD_HINT,
  tokenTotal,
  hitRate,
  mayContainUsage,
  localDayString,
  normalizeTimestamp,
  parseSubagentInfo,
  extractCallFromLine,
  sessionRoot,
  walkJsonlFiles,
  computeHeadHash,
  computeWindowHash,
};
