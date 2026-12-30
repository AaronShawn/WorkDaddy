'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  getTemplateMeta,
  buildTemplateCss,
  buildBrandLogoSvg,
} = require('./session-export-templates');

const REPO_URL = 'https://github.com/Ghost64847/WorkDaddy';
const REDACTED = '[REDACTED]';
const MAX_PREVIEW_CHARS = 4000;

const TOKEN_FIELDS = {
  input: ['input_tokens', 'prompt_tokens', 'inputTokens', 'promptTokens'],
  output: ['output_tokens', 'completion_tokens', 'outputTokens', 'completionTokens'],
  cacheRead: ['cache_read_input_tokens', 'cache_read_tokens', 'cacheReadTokens', 'cached_tokens', 'cacheTokens'],
};

const ASSIGNMENT_KEY = '(?:password|passwd|pwd|token|access_token|refresh_token|id_token|secret|client_secret|api[_-]?key|apikey|authorization)';

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function redactText(text, options) {
  const opts = options || {};
  let out = String(text == null ? '' : text);
  let count = 0;
  const replace = (regex, replacement) => {
    out = out.replace(regex, (...args) => {
      count += 1;
      return typeof replacement === 'function' ? replacement(...args) : replacement;
    });
  };

  replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ' + REDACTED);
  replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{4,})?\b/g, REDACTED);
  replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, REDACTED);
  replace(/\b(?:gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,})\b/g, REDACTED);
  replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED);
  replace(/\bAIza[0-9A-Za-z_-]{35,}\b/g, REDACTED);
  replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, REDACTED);

  const quotedRe = new RegExp('((?:["\'])?\\b' + ASSIGNMENT_KEY + '\\b(?:["\'])?\\s*[:=]\\s*)(["\'])([^"\'\\r\\n]{1,1000})\\2', 'gi');
  replace(quotedRe, (match, prefix, quote) => prefix + quote + REDACTED + quote);
  const bareRe = new RegExp('((?:["\'])?\\b' + ASSIGNMENT_KEY + '\\b(?:["\'])?\\s*[:=]\\s*)(?!["\'\\[])(?!Bearer\\b|REDACTED\\b)([^\\s"\',;{}()\\[\\]]{4,})', 'gi');
  replace(bareRe, (match, prefix) => prefix + REDACTED);

  if (opts.maskPaths === true) {
    replace(/([A-Za-z]:\\\\Users\\\\)[^\\/\s"'<>|:*?]+/gi, (m, prefix) => prefix + '<user>');
    replace(/([A-Za-z]:\\Users\\)[^\\/\s"'<>|:*?]+/gi, (m, prefix) => prefix + '<user>');
    replace(/([A-Za-z]:\/Users\/)[^/\s"'<>|:*?]+/gi, (m, prefix) => prefix + '<user>');
    replace(/(\/Users\/)[^/\s"'<>]+/g, (m, prefix) => prefix + '<user>');
    replace(/(\/home\/)[^/\s"'<>]+/g, (m, prefix) => prefix + '<user>');
  }

  if (opts.maskContacts === true || opts.maskEmails === true) {
    replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]');
  }
  if (opts.maskContacts === true || opts.maskPhones === true) {
    replace(/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)|(?<!\d)\+\d{1,3}[- ]?\d{6,12}(?!\d)/g, '[REDACTED_PHONE]');
  }

  return { text: out, count };
}

function makeRedactor(options) {
  const opts = options || {};
  const shouldRedactSecrets = opts.redact !== false;
  const shouldMaskPaths = opts.maskPaths === true;
  if (!shouldRedactSecrets && !shouldMaskPaths && !opts.maskContacts && !opts.maskPii && !opts.maskEmails && !opts.maskPhones) {
    return (value) => String(value == null ? '' : value);
  }
  return (value) => {
    let out = String(value == null ? '' : value);
    if (shouldRedactSecrets) {
      out = redactText(out, {
        maskPaths: shouldMaskPaths,
        maskContacts: opts.maskContacts === true || opts.maskPii === true,
        maskEmails: opts.maskEmails === true,
        maskPhones: opts.maskPhones === true,
      }).text;
    } else if (shouldMaskPaths) {
      out = out.replace(/([A-Za-z]:\\\\Users\\\\)[^\\/\s"'<>|:*?]+/gi, '$1<user>')
        .replace(/([A-Za-z]:\\Users\\)[^\\/\s"'<>|:*?]+/gi, '$1<user>')
        .replace(/([A-Za-z]:\/Users\/)[^/\s"'<>|:*?]+/gi, '$1<user>')
        .replace(/(\/Users\/)[^/\s"'<>]+/g, '$1<user>')
        .replace(/(\/home\/)[^/\s"'<>]+/g, '$1<user>');
    }
    return out;
  };
}

function normalizeTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 && value > 1e9 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 && num > 1e9 ? Math.round(num * 1000) : Math.round(num);
    }
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function toIso(ms) {
  if (!ms || !Number.isFinite(ms)) return null;
  try { return new Date(ms).toISOString(); } catch (_) { return null; }
}

function formatTimestamp(isoOrMs) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs || '');
  if (!Number.isFinite(ms) || !ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function numberField(source, fields) {
  for (const field of fields) {
    const n = Number(source && source[field]);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 0;
}

function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const input = numberField(raw, TOKEN_FIELDS.input);
  const output = numberField(raw, TOKEN_FIELDS.output);
  let cacheRead = numberField(raw, TOKEN_FIELDS.cacheRead);
  if (!cacheRead && raw.prompt_tokens_details && typeof raw.prompt_tokens_details === 'object') {
    cacheRead = numberField(raw.prompt_tokens_details, ['cached_tokens']);
  }
  if (!(input || output || cacheRead)) return null;
  return { input, output, cacheRead };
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
    || textOf(record && record.providerData && (record.providerData.model || record.providerData.requestModelId || record.providerData.requestModelName))
    || textOf(record && record.model)
    || textOf(record && record.modelName)
    || textOf(usage && usage.model)
    || '';
}

function safeStringify(value) {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  try { return JSON.stringify(value, null, 2); } catch (_) { return String(value); }
}

function previewText(value, limit) {
  const text = String(value == null ? '' : value);
  const cap = limit || MAX_PREVIEW_CHARS;
  if (text.length <= cap) return text;
  return text.slice(0, cap) + '\n... [已截断，共 ' + text.length + ' 字符]';
}

function collectTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const item of content) {
    if (typeof item === 'string') parts.push(item);
    else if (item && typeof item === 'object') {
      if (item.type === 'text' || item.type === 'input_text' || item.type === 'output_text' || (!item.type && typeof item.text === 'string')) {
        if (typeof item.text === 'string') parts.push(item.text);
      }
    }
  }
  return parts.join('\n');
}

function extractThinkingText(record) {
  const pieces = [];
  const pushText = (value) => {
    if (typeof value === 'string' && value.trim()) pieces.push(value.trim());
  };
  pushText(record.thinking);
  if (typeof record.text === 'string') pushText(record.text);
  if (Array.isArray(record.rawContent)) {
    for (const item of record.rawContent) {
      if (item && typeof item.text === 'string') pushText(item.text);
      else if (typeof item === 'string') pushText(item);
    }
  } else {
    pushText(record.rawContent);
  }
  if (typeof record.content === 'string') pushText(record.content);
  else if (Array.isArray(record.content)) {
    for (const item of record.content) {
      if (item && (item.type === 'thinking' || item.type === 'reasoning' || item.type === 'reasoning_text')) {
        pushText(item.thinking || item.text);
      } else if (item && !item.type && typeof item.text === 'string') {
        pushText(item.text);
      }
    }
  }
  if (Array.isArray(record.summary)) {
    for (const item of record.summary) pushText(item && (item.text || item.summary));
  }
  return pieces.join('\n\n').trim();
}

const STRIP_BLOCK_TAGS = [
  'system-reminder',
  'cb_summary',
  'conversation_history_summary',
  'memory_and_skills_reminder',
  'project_context',
  'project_layout',
  'user_info',
  'identity_context',
  'product_identity',
  'tone_and_style',
  'user_custom_instructions',
  'connector-status',
  'current_time',
  'craft_mode',
  'attached_files',
  'user_references',
  'manually_attached_skills',
  'previous_user_message',
  'previous_assistant_message',
  'previous_tool_call',
  'additional_data',
  'task-notification',
];

const KNOWN_PROTOCOL_TAGS = Array.from(new Set([
  ...STRIP_BLOCK_TAGS,
  'teammate-message',
  'user_query',
]));
const STRIP_BLOCK_RE = new RegExp(
  '<(' + STRIP_BLOCK_TAGS.join('|') + ')\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>',
  'gi'
);
const KNOWN_TAG_ORPHAN_RE = new RegExp(
  '</?(?:' + KNOWN_PROTOCOL_TAGS.join('|') + ')\\b[^>\\r\\n]*>',
  'gi'
);
const KNOWN_TAG_TRUNCATED_RE = new RegExp(
  '</?(?:' + KNOWN_PROTOCOL_TAGS.join('|') + ')\\b[^>\\r\\n]*(?=\\r?$)',
  'gm'
);

function protectCodeSegments(text) {
  const stash = [];
  const keep = (value) => {
    stash.push(value);
    return '\u0000WDCODE' + (stash.length - 1) + '\u0000';
  };
  const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const outsideFences = [];
  for (let i = 0; i < lines.length; i += 1) {
    const open = lines[i].match(/^[ \t]{0,3}(`{3,}|~{3,})/);
    if (!open) {
      outsideFences.push(lines[i]);
      continue;
    }
    const marker = open[1];
    const chClass = marker.charAt(0) === '`' ? '`' : '~';
    const closeRe = new RegExp('^[ \\t]{0,3}' + chClass + '{' + marker.length + ',}[ \\t]*$');
    const block = [lines[i]];
    for (i += 1; i < lines.length; i += 1) {
      block.push(lines[i]);
      if (closeRe.test(lines[i])) break;
    }
    outsideFences.push(keep(block.join('\n')));
  }
  const outsideInline = outsideFences.join('\n')
    .replace(/(?<!`)(`+)([\s\S]*?)\1(?!`)/g, (match) => keep(match));
  return {
    text: outsideInline,
    restore(value) {
      return value.replace(/\u0000WDCODE(\d+)\u0000/g, (match, idx) => (
        stash[Number(idx)] !== undefined ? stash[Number(idx)] : match
      ));
    },
  };
}

function decodeXmlAttribute(value) {
  return String(value || '')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function readXmlAttribute(attrs, name) {
  const source = String(attrs || '');
  const re = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const match = source.match(re);
  if (match) {
    const value = match[1] !== undefined ? match[1] : match[2] !== undefined ? match[2] : match[3];
    return decodeXmlAttribute(value).trim().replace(/^["']/, '');
  }
  const openQuote = source.match(new RegExp('\\b' + name + '\\s*=\\s*["\']([^\\r\\n]*)$', 'i'));
  return openQuote ? decodeXmlAttribute(openQuote[1]).trim() : '';
}

function formatTeammateCallout(attrs, body) {
  const id = readXmlAttribute(attrs, 'teammate_id').replace(/[<>]/g, '');
  const summary = readXmlAttribute(attrs, 'summary').replace(/\s+/g, ' ');
  const label = id ? '子代理消息（' + id + '）' : '子代理消息';
  const head = '> **' + label + '**' + (summary ? '：' + summary : '');
  const cleanBody = body ? sanitizeTranscriptText(body) : '';
  return head + (cleanBody ? '\n\n' + cleanBody : '');
}

function sanitizeTranscriptText(text) {
  const protectedCode = protectCodeSegments(text);
  let out = protectedCode.text;
  for (let pass = 0; pass < 2; pass += 1) {
    out = out.replace(STRIP_BLOCK_RE, '');
  }
  out = out.replace(/<teammate-message\b([^>]*)>([\s\S]*?)<\/teammate-message\s*>/gi, (m, attrs, body) => (
    '\n\n' + formatTeammateCallout(attrs, body) + '\n\n'
  ));
  out = out.replace(/<teammate-message\b([^>\r\n]*)>/gi, (m, attrs) => (
    formatTeammateCallout(attrs, '') + '\n\n'
  ));
  out = out.replace(/<teammate-message\b([^>\r\n]*)(?=\r?$)/gm, (m, attrs) => (
    formatTeammateCallout(attrs, '')
  ));
  out = out.replace(/<\/?user_query\b[^>\r\n]*>/gi, '');
  out = out.replace(KNOWN_TAG_ORPHAN_RE, '');
  out = out.replace(KNOWN_TAG_TRUNCATED_RE, '');
  out = out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return protectedCode.restore(out).trim();
}

function cleanUserText(raw) {
  return sanitizeTranscriptText(raw);
}

function cleanTitleValue(value, maxLength, stripMarkdownPrefix) {
  if (value == null) return '';
  const clean = sanitizeTranscriptText(String(value));
  const summaryMatch = clean.match(/^>\s*\*\*子代理消息(?:（[^）]*）)?\*\*[：:]\s*(.+)$/m);
  let candidate = '';
  if (summaryMatch) {
    candidate = summaryMatch[1];
  } else if (stripMarkdownPrefix) {
    const firstLine = clean.split(/\r?\n/).find((line) => line.replace(/^[>\s#]+/, '').trim());
    candidate = firstLine || '';
  } else {
    candidate = clean;
  }
  candidate = candidate
    .replace(stripMarkdownPrefix ? /^[>\s#]+/ : /^$/, '')
    .replace(/<\/?(?:teammate-message|user_query|system-reminder)\b[^>]*/gi, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return maxLength && candidate.length > maxLength ? candidate.slice(0, maxLength) : candidate;
}

function outputToText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item.text === 'string') return item.text;
      if (item && typeof item.content === 'string') return item.content;
      return safeStringify(item);
    }).join('\n');
  }
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text;
    if (typeof value.output === 'string') return value.output;
    if (value.content !== undefined) return outputToText(value.content);
  }
  return safeStringify(value);
}

function collectFiles(value, out) {
  if (!value) return;
  if (typeof value === 'string') {
    if (value.trim()) out.add(value.trim());
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFiles(item, out);
    return;
  }
  if (typeof value === 'object') {
    const candidate = value.filePath || value.file_path || value.path || value.file;
    if (typeof candidate === 'string' && candidate.trim()) {
      out.add(candidate.trim());
      return;
    }
    if (Array.isArray(value.files)) {
      collectFiles(value.files, out);
      return;
    }
    for (const key of Object.keys(value)) {
      if (/[./\\]/.test(key)) out.add(key);
    }
  }
}

function parseWorkBuddyTranscript(jsonlPathOrContent, options) {
  const opts = options || {};
  let content = '';
  let filePath = '';
  if (Buffer.isBuffer(jsonlPathOrContent)) {
    content = jsonlPathOrContent.toString('utf8');
  } else if (typeof jsonlPathOrContent === 'string') {
    const trimmed = jsonlPathOrContent.trim();
    const looksLikeJson = trimmed.charCodeAt(0) === 123 || trimmed.charCodeAt(0) === 91;
    if (trimmed && !looksLikeJson && !trimmed.includes('\n') && fs.existsSync(jsonlPathOrContent)) {
      filePath = jsonlPathOrContent;
      content = fs.readFileSync(filePath, 'utf8');
    } else {
      content = jsonlPathOrContent;
    }
  }

  const cleanInput = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content;
  const lines = String(cleanInput).split(/\r?\n/);
  const turns = [];
  const toolRegistry = new Map();
  const allToolRefs = [];
  const seenUsageLines = new Set();
  let lastAssistantTurn = null;
  let sessionId = opts.sessionId || '';
  let titleFromMeta = '';
  let sessionModel = '';
  let firstTs = 0;
  let lastTs = 0;
  let parseErrors = 0;
  let modelCallCount = 0;
  const totals = { input: 0, output: 0, cacheRead: 0 };

  const makeTurn = (role, ts, model) => {
    const turn = {
      index: turns.length + 1,
      role,
      timestamp: toIso(ts) || null,
      model: model || sessionModel || '',
      text: '',
      thinking: '',
      tools: [],
      filesChanged: [],
      usage: null,
    };
    turns.push(turn);
    return turn;
  };

  const ensureAssistantTurn = (ts, model) => {
    if (lastAssistantTurn) {
      if (model && !lastAssistantTurn.model) lastAssistantTurn.model = model;
      if (ts && !lastAssistantTurn.timestamp) lastAssistantTurn.timestamp = toIso(ts);
      return lastAssistantTurn;
    }
    lastAssistantTurn = makeTurn('assistant', ts, model);
    return lastAssistantTurn;
  };

  const appendText = (turn, text) => {
    if (!text) return;
    turn.text = turn.text ? turn.text + '\n\n' + text : text;
  };

  const appendThinking = (turn, text) => {
    if (!turn || !text) return;
    turn.thinking = turn.thinking ? turn.thinking + '\n\n' + text : text;
  };

  const addTool = (turn, source) => {
    if (!turn || !source || typeof source !== 'object') return null;
    const fn = source.function && typeof source.function === 'object' ? source.function : source;
    const name = source.name || fn.name || source.tool || source.tool_name || 'tool';
    const argsRaw = fn.arguments !== undefined ? fn.arguments
      : fn.args !== undefined ? fn.args
      : fn.input !== undefined ? fn.input
      : source.arguments !== undefined ? source.arguments
      : source.args !== undefined ? source.args
      : source.input;
    const tool = {
      name: String(name || 'tool'),
      argsPreview: previewText(safeStringify(argsRaw), MAX_PREVIEW_CHARS),
      status: 'pending',
      outputPreview: '',
    };
    turn.tools.push(tool);
    const callId = source.callId || source.call_id || source.tool_call_id || source.tool_use_id || source.id || fn.id || '';
    const ref = { tool, turn };
    allToolRefs.push(ref);
    if (callId && typeof callId === 'string') toolRegistry.set(callId, ref);
    return tool;
  };

  const applyToolResult = (source) => {
    if (!source || typeof source !== 'object') return;
    const callId = source.callId || source.tool_use_id || source.call_id || source.tool_call_id || '';
    let ref = (callId && toolRegistry.get(callId)) || null;
    // Only fall back to a pending tool call when no explicit callId is present,
    // and restrict the fallback to the current assistant turn to avoid mis-attaching results.
    if (!ref && !callId && lastAssistantTurn) {
      for (let i = 0; i < allToolRefs.length; i += 1) {
        if (allToolRefs[i].turn === lastAssistantTurn && allToolRefs[i].tool.status === 'pending') {
          ref = allToolRefs[i];
          break;
        }
      }
    }
    let targetTurn = ref ? ref.turn : lastAssistantTurn;
    if (!targetTurn && (source.output !== undefined || source.content !== undefined || source.text !== undefined)) {
      targetTurn = ensureAssistantTurn(normalizeTimestamp(source.timestamp), modelOf(source));
    }
    const tool = ref ? ref.tool : addTool(targetTurn, { name: source.name || 'tool_result', arguments: '' });
    if (!tool) return;
    const rawOutput = source.output !== undefined ? source.output
      : source.content !== undefined ? source.content
      : source.result !== undefined ? source.result
      : source.text;
    const outText = outputToText(rawOutput);
    const nested = rawOutput && typeof rawOutput === 'object' && !Array.isArray(rawOutput) ? rawOutput : {};
    const isError = Boolean(
      source.is_error || source.isError === true
      || nested.is_error || nested.isError
      || source.status === 'error' || source.status === 'failed'
      || (source.providerData && source.providerData.isError)
    );
    tool.outputPreview = previewText(outText, MAX_PREVIEW_CHARS);
    tool.status = isError ? 'error' : 'success';
  };

  const handleContentItems = (turn, content) => {
    let thinking = '';
    if (!Array.isArray(content) || !turn) return thinking;
    const thinkParts = [];
    for (const item of content) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'thinking') {
        if (item.thinking || item.text) thinkParts.push(String(item.thinking || item.text));
      } else if (item.type === 'reasoning') {
        if (item.text) thinkParts.push(String(item.text));
      } else if (item.type === 'tool_use' || item.type === 'tool_call') {
        addTool(turn, item);
      } else if (item.type === 'tool_result' || item.type === 'function_call_result') {
        applyToolResult(item);
      }
    }
    thinking = thinkParts.join('\n\n');
    return thinking;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.charCodeAt(0) !== 123) continue;
    // Deduplicate exact replayed JSONL lines before appending body text or tools.
    if (seenUsageLines.has(line)) continue;
    seenUsageLines.add(line);
    let record;
    try {
      record = JSON.parse(line);
    } catch (_) {
      parseErrors += 1;
      continue;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record) || record.isSnapshotUpdate) continue;

    const ts = normalizeTimestamp(record.timestamp || record.created_at || record.createdAt || (record.message && record.message.timestamp));
    if (ts) {
      if (!firstTs || ts < firstTs) firstTs = ts;
      if (!lastTs || ts > lastTs) lastTs = ts;
    }

    const recSessionId = record.sessionId || record.conversationId || record.session_id
      || (record.payload && record.payload.sessionId) || '';
    if (!sessionId && typeof recSessionId === 'string' && recSessionId.trim()) sessionId = recSessionId.trim();
    if (typeof record.title === 'string' && record.title.trim() && !titleFromMeta) titleFromMeta = record.title.trim();
    if (typeof record.aiTitle === 'string' && record.aiTitle.trim() && !titleFromMeta) titleFromMeta = record.aiTitle.trim();
    if (typeof record.customTitle === 'string' && record.customTitle.trim()) titleFromMeta = record.customTitle.trim();

    const type = String(record.type || '').toLowerCase();
    const role = String(record.role || (record.message && record.message.role) || '').toLowerCase();
    const content = record.content !== undefined ? record.content : (record.message && record.message.content);
    const usageRaw = (record.message && record.message.usage)
      || record.usage
      || (record.providerData && (record.providerData.usage || record.providerData.rawUsage))
      || null;
    const msgModel = modelOf(record, usageRaw);
    if (msgModel) sessionModel = msgModel;

    if (type === 'session_meta' || type === 'session-meta' || type === 'ai-title' || type === 'summary' || type === 'file-history-snapshot' || type === 'acp-terminal-state' || type === 'context-usage' || type === 'resend-fork-notice') {
      continue;
    }

    if (type === 'user' || role === 'user') {
      const rawText = collectTextFromContent(content) || (typeof record.text === 'string' ? record.text : '');
      const userText = cleanUserText(rawText);
      const contentTools = Array.isArray(content) ? content.filter((it) => it && (it.type === 'tool_result' || it.type === 'function_call_result')) : [];
      if (userText) {
        const turn = makeTurn('user', ts, msgModel);
        turn.text = userText;
        lastAssistantTurn = null;
        const fileSet = new Set();
        collectFiles(record.turnFileChanges, fileSet);
        collectFiles(record.filesChanged, fileSet);
        turn.filesChanged = Array.from(fileSet);
        for (const item of contentTools) applyToolResult(item);
      } else {
        for (const item of contentTools) applyToolResult(item);
        if (lastAssistantTurn) {
          const fileSet = new Set(lastAssistantTurn.filesChanged);
          collectFiles(record.turnFileChanges, fileSet);
          lastAssistantTurn.filesChanged = Array.from(fileSet);
        }
      }
    } else if (type === 'reasoning' || type === 'thinking') {
      const thinking = extractThinkingText(record);
      if (thinking) {
        const turn = ensureAssistantTurn(ts, msgModel);
        appendThinking(turn, thinking);
        if (msgModel) turn.model = msgModel;
      }
    } else if (type === 'function_call' || type === 'tool_use' || type === 'tool-call') {
      const turn = ensureAssistantTurn(ts, msgModel);
      addTool(turn, record);
      if (msgModel) turn.model = msgModel;
    } else if (type === 'function_call_result' || type === 'tool_result' || type === 'tool-result') {
      applyToolResult(record);
    } else if (role === 'assistant' || type === 'assistant' || type === 'message') {
      const target = ensureAssistantTurn(ts, msgModel);
      const text = collectTextFromContent(content) || (typeof record.text === 'string' ? record.text : '');
      appendText(target, sanitizeTranscriptText(text));
      const inlineThinking = handleContentItems(target, content);
      if (inlineThinking) appendThinking(target, inlineThinking);
      if (Array.isArray(record.tool_calls)) {
        for (const call of record.tool_calls) addTool(target, call);
      }
      const fileSet = new Set(target.filesChanged);
      collectFiles(record.turnFileChanges, fileSet);
      collectFiles(record.filesChanged, fileSet);
      target.filesChanged = Array.from(fileSet);
      if (msgModel) target.model = msgModel;
    }

    const usage = normalizeUsage(usageRaw);
    if (usage) {
      modelCallCount += 1;
      totals.input += usage.input;
      totals.output += usage.output;
      totals.cacheRead += usage.cacheRead;
      const target = role === 'user' ? lastAssistantTurn : ensureAssistantTurn(ts, msgModel);
      if (target) {
        if (!target.usage) target.usage = { input: 0, output: 0, cacheRead: 0 };
        target.usage.input += usage.input;
        target.usage.output += usage.output;
        target.usage.cacheRead += usage.cacheRead;
        if (msgModel) target.model = msgModel;
      }
    }
  }

  const cleanTurns = turns.filter((turn) => turn.text.trim() || turn.thinking.trim() || turn.tools.length
    || turn.filesChanged.length || turn.usage);
  cleanTurns.forEach((turn, idx) => {
    turn.index = idx + 1;
    turn.model = turn.model || sessionModel || '';
  });

  let firstUserLine = '';
  for (const turn of cleanTurns) {
    if (turn.role === 'user' && turn.text.trim()) {
      firstUserLine = cleanTitleValue(turn.text, 48, true);
      break;
    }
  }

  const totalTokens = totals.input + totals.output;
  const hitRate = totals.input > 0
    ? Math.round((Math.min(totals.cacheRead, totals.input) / totals.input) * 1000) / 10
    : 0;

  if (!sessionId && filePath) sessionId = path.basename(filePath).replace(/\.jsonl$/i, '');

  const explicitTitle = cleanTitleValue(opts.title, 0, false);
  const metaTitle = cleanTitleValue(titleFromMeta, 0, false);

  return {
    title: explicitTitle || metaTitle || firstUserLine || '未命名会话',
    sessionId: sessionId || '',
    model: sessionModel || '',
    startedAt: toIso(firstTs),
    endedAt: toIso(lastTs),
    stats: {
      turns: cleanTurns.length,
      calls: modelCallCount,
      totalTokens,
      inputTokens: totals.input,
      outputTokens: totals.output,
      cacheReadTokens: totals.cacheRead,
      hitRate,
    },
    turns: cleanTurns,
    parseErrors,
  };
}

function prettyJsonIfPossible(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return String(text || '');
  try { return JSON.stringify(JSON.parse(trimmed), null, 2); } catch (_) { return String(text || ''); }
}

function codeFence(content, lang) {
  const runs = String(content || '').match(/`+/g) || [];
  const maxRun = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return fence + (lang || '') + '\n' + content + '\n' + fence;
}

function formatInt(value) {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}

function formatPercent(value) {
  const n = Number(value) || 0;
  return (Math.round(n * 10) / 10).toString() + '%';
}

function exportSessionMarkdown(parsed, options) {
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  const opts = options || {};
  const redact = makeRedactor(opts);
  const includeThinking = opts.includeThinking !== false;
  const includeTools = opts.includeTools !== false;
  const stats = data.stats || {};
  const turns = Array.isArray(data.turns) ? data.turns : [];
  const lines = [];

  lines.push('# ' + redact(data.title || '未命名会话'), '');
  lines.push('- 会话 ID：`' + redact(data.sessionId || '未知').replace(/`/g, "'") + '`');
  if (data.model) lines.push('- 模型：`' + redact(data.model).replace(/`/g, "'") + '`');
  if (data.startedAt || data.endedAt) {
    lines.push('- 时间范围：' + (formatTimestamp(data.startedAt) || '未知') + ' 至 ' + (formatTimestamp(data.endedAt) || '未知'));
  }
  lines.push('- 统计：' + (stats.turns != null ? stats.turns : turns.length) + ' 个消息条目 · 模型调用 ' + (stats.calls || 0) + ' 次 · Token 总计 ' + formatInt(stats.totalTokens) + '（输入 ' + formatInt(stats.inputTokens) + ' / 输出 ' + formatInt(stats.outputTokens) + ' / 缓存读取 ' + formatInt(stats.cacheReadTokens) + '，缓存命中率 ' + formatPercent(stats.hitRate) + '）');
  lines.push('', '---', '');

  for (const turn of turns) {
    const num = String(turn.index || 0).padStart(2, '0');
    const roleLabel = turn.role === 'user' ? '用户' : '助手';
    lines.push('## ' + num + ' · ' + roleLabel, '');
    const metaBits = [];
    if (turn.timestamp) metaBits.push(formatTimestamp(turn.timestamp));
    if (turn.model) metaBits.push('模型 `' + redact(turn.model).replace(/`/g, "'") + '`');
    if (metaBits.length) lines.push('> ' + metaBits.join(' · '), '');
    if (turn.text && turn.text.trim()) lines.push(redact(turn.text.trim()), '');

    if (includeThinking && turn.thinking && turn.thinking.trim()) {
      lines.push('<details>' + (opts.openThinking === true ? ' open' : ''), '<summary>思考过程</summary>', '', redact(turn.thinking.trim()), '', '</details>', '');
    }

    if (includeTools && Array.isArray(turn.tools) && turn.tools.length) {
      lines.push('<details>', '<summary>工具调用（' + turn.tools.length + '）</summary>', '');
      turn.tools.forEach((tool, idx) => {
        const statusLabel = tool.status === 'success' ? '成功' : tool.status === 'error' ? '失败' : '待完成';
        lines.push('#### ' + (idx + 1) + '. `' + redact(tool.name || 'tool').replace(/`/g, "'") + '` · ' + statusLabel, '');
        if (tool.argsPreview) lines.push('参数：', '', codeFence(redact(prettyJsonIfPossible(tool.argsPreview)), 'json'), '');
        if (tool.outputPreview) lines.push('输出：', '', codeFence(redact(tool.outputPreview), 'text'), '');
      });
      lines.push('</details>', '');
    }

    if (Array.isArray(turn.filesChanged) && turn.filesChanged.length) {
      lines.push('**文件变更**：' + turn.filesChanged.map((file) => '`' + redact(file).replace(/`/g, "'") + '`').join('、'), '');
    }
    if (turn.usage) {
      lines.push('<sub>Token：输入 ' + formatInt(turn.usage.input) + ' · 输出 ' + formatInt(turn.usage.output) + ' · 缓存读取 ' + formatInt(turn.usage.cacheRead) + '</sub>', '');
    }
    lines.push('---', '');
  }

  if (opts.brandPromo !== false) {
    const meta = opts.template ? getTemplateMeta(opts.template) : null;
    lines.push('> 由 [WorkDaddy](https://github.com/Ghost64847/WorkDaddy) 导出' + (meta ? ' · 模板：' + meta.name + ' ' + meta.nameEn : '') + ' · 开源、本地、零遥测');
  }
  return lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trim() + '\n';
}

function formatEmphasis(escaped) {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\n]+)_(?![\w])/g, '$1<em>$2</em>');
}

function renderInline(rawText) {
  const raw = String(rawText == null ? '' : rawText);
  const stash = [];
  const keep = (html) => {
    stash.push(html);
    return '%%WDSTASH' + (stash.length - 1) + '%%';
  };

  let working = raw.replace(/`([^`\n]+)`/g, (m, code) => keep('<code>' + escapeHtml(code) + '</code>'));
  working = working.replace(/\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m, label, url) => {
    const cleanUrl = url.trim();
    if (/^https?:\/\//i.test(cleanUrl)) {
      return keep('<a href="' + escapeHtml(cleanUrl) + '" target="_blank" rel="noopener noreferrer">' + formatEmphasis(escapeHtml(label)) + '</a>');
    }
    return keep(formatEmphasis(escapeHtml(label)));
  });
  working = working.replace(/https?:\/\/[^\s<>"'`]+/g, (url) => {
    const trailing = url.match(/[.,;:!?。)）]+$/);
    const cleanUrl = trailing ? url.slice(0, -trailing[0].length) : url;
    const tail = trailing ? trailing[0] : '';
    if (!cleanUrl) return url;
    return keep('<a href="' + escapeHtml(cleanUrl) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(cleanUrl) + '</a>') + escapeHtml(tail);
  });

  let html = formatEmphasis(escapeHtml(working));
  html = html.replace(/%%WDSTASH(\d+)%%/g, (m, idx) => stash[Number(idx)] || '');
  return html;
}

function isTableSeparator(line) {
  if (!line || line.indexOf('-') === -1 || line.indexOf('|') === -1) return false;
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let s = String(line || '').trim();
  if (s.charAt(0) === '|') s = s.slice(1);
  if (s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function tableAlign(cell) {
  const t = String(cell || '').trim();
  const left = t.charAt(0) === ':';
  const right = t.charAt(t.length - 1) === ':';
  if (left && right) return 'center';
  if (right) return 'right';
  return 'left';
}

function isSpecialLine(lines, index) {
  const line = lines[index] || '';
  if (!line.trim()) return true;
  if (/^\s*(`{3,}|~{3,})/.test(line)) return true;
  if (/^#{1,6}\s/.test(line)) return true;
  if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (/^\s{0,3}(?:[-+*]|\d{1,6}[.)])\s+/.test(line)) return true;
  if (line.includes('|') && isTableSeparator(lines[index + 1])) return true;
  return false;
}

function renderMarkdownToHtml(markdown, depth) {
  const levelDepth = depth || 0;
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = line.match(/^(`{3,}|~{3,})\s*([\w.+-]*)\s*$/);
    if (fence) {
      const markerChar = fence[1].charAt(0);
      const markerLen = fence[1].length;
      const closeRe = new RegExp('^\\s*' + (markerChar === '`' ? '`' : '~') + '{' + markerLen + ',}\\s*$');
      const codeLines = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const code = codeLines.join('\n');
      const rawLang = fence[2] || '';
      const safeLang = rawLang.replace(/[^a-zA-Z0-9_-]/g, '');
      out.push('<div class="wd-code"><div class="wd-code-bar"><span class="wd-lang">' + escapeHtml(rawLang || 'code')
        + '</span><button type="button" class="wd-copy-btn" aria-label="复制代码">复制</button></div><pre><code class="language-'
        + (safeLang || 'text') + '">' + escapeHtml(code) + '</code></pre></div>');
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const tag = 'h' + Math.min(6, heading[1].length + 1);
      out.push('<' + tag + '>' + renderInline(heading[2]) + '</' + tag + '>');
      i += 1;
      continue;
    }

    if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      const inner = levelDepth < 5 ? renderMarkdownToHtml(quoteLines.join('\n'), levelDepth + 1) : escapeHtml(quoteLines.join('\n'));
      out.push('<blockquote>' + inner + '</blockquote>');
      continue;
    }

    if (line.includes('|') && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const seps = splitTableRow(lines[i + 1]);
      const aligns = headers.map((_, idx) => tableAlign(seps[idx]));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !/^\s*(?:#{1,6}\s|>)/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      let tableHtml = '<div class="wd-table-wrap"><table><thead><tr>';
      headers.forEach((cell, idx) => {
        tableHtml += '<th align="' + aligns[idx] + '">' + renderInline(cell) + '</th>';
      });
      tableHtml += '</tr></thead><tbody>';
      for (const row of rows) {
        tableHtml += '<tr>';
        headers.forEach((_, idx) => {
          tableHtml += '<td align="' + aligns[idx] + '">' + renderInline(row[idx] || '') + '</td>';
        });
        tableHtml += '</tr>';
      }
      tableHtml += '</tbody></table></div>';
      out.push(tableHtml);
      continue;
    }

    const ulMatch = line.match(/^\s{0,3}[-+*]\s+(.+)$/);
    const olMatch = line.match(/^\s{0,3}\d{1,6}[.)]\s+(.+)$/);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const itemRe = ordered ? /^\s{0,3}\d{1,6}[.)]\s+(.+)$/ : /^\s{0,3}[-+*]\s+(.+)$/;
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(itemRe);
        if (!m) break;
        items.push('<li>' + renderInline(m[1]) + '</li>');
        i += 1;
      }
      out.push(ordered ? '<ol>' + items.join('') + '</ol>' : '<ul>' + items.join('') + '</ul>');
      continue;
    }

    const para = [];
    while (i < lines.length && !isSpecialLine(lines, i)) {
      para.push(lines[i]);
      i += 1;
    }
    if (para.length) {
      out.push('<p>' + para.map((textLine) => renderInline(textLine)).join('<br>') + '</p>');
    } else {
      i += 1;
    }
  }

  return out.join('\n');
}

const CLIENT_JS = `
(function () {
  var folds = Array.prototype.slice.call(document.querySelectorAll('details.wd-fold'));
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
  }
  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!btn) return;
    if (btn.classList.contains('wd-copy-btn')) {
      var wrap = btn.closest('.wd-code');
      var code = wrap && wrap.querySelector('code');
      var text = code ? code.textContent : '';
      var done = function () {
        btn.textContent = '已复制';
        setTimeout(function () { btn.textContent = '复制'; }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
      } else {
        fallbackCopy(text);
        done();
      }
      return;
    }
    var action = btn.getAttribute('data-wd-action');
    if (action === 'expand' || action === 'collapse') {
      folds.forEach(function (d) { d.open = action === 'expand'; });
    } else if (action === 'print') {
      window.print();
    }
  });
  var saved = null;
  window.addEventListener('beforeprint', function () {
    saved = folds.map(function (d) { return d.open; });
    folds.forEach(function (d) { d.open = true; });
  });
  window.addEventListener('afterprint', function () {
    if (!saved) return;
    folds.forEach(function (d, i) { d.open = saved[i]; });
    saved = null;
  });
})();
`.trim();

function renderToolSectionHtml(tools, redact) {
  const chipsShown = tools.slice(0, 8).map((tool) => '<span class="wd-tool-chip">' + escapeHtml(redact(tool.name)) + '</span>').join('');
  const extraChip = tools.length > 8 ? '<span class="wd-tool-chip">+' + (tools.length - 8) + '</span>' : '';
  const cards = tools.map((tool, idx) => {
    const statusLabel = tool.status === 'success' ? '成功' : tool.status === 'error' ? '失败' : '待完成';
    const statusClass = tool.status === 'error' ? 'wd-tool-status is-error' : 'wd-tool-status';
    let card = '<div class="wd-tool"><div class="wd-tool-head"><span class="wd-tool-chip">'
      + escapeHtml(redact(tool.name)) + '</span><span class="wd-tool-label">#' + (idx + 1) + '</span><span class="' + statusClass + '">' + statusLabel + '</span></div>';
    if (tool.argsPreview) {
      card += '<div class="wd-tool-section"><div class="wd-tool-label">参数 Parameters</div><pre class="wd-tool-pre"><code>'
        + escapeHtml(redact(prettyJsonIfPossible(tool.argsPreview))) + '</code></pre></div>';
    }
    if (tool.outputPreview) {
      card += '<div class="wd-tool-section"><div class="wd-tool-label">输出 Result</div><pre class="wd-tool-pre"><code>'
        + escapeHtml(redact(tool.outputPreview)) + '</code></pre></div>';
    }
    card += '</div>';
    return card;
  }).join('');

  return '<details class="wd-fold wd-tools-fold"><summary><span>工具调用 Tools</span><span class="wd-summary-count">'
    + tools.length + '</span><span class="wd-summary-chips">' + chipsShown + extraChip
    + '</span></summary><div class="wd-tools-list">' + cards + '</div></details>';
}

function exportSessionHtml(parsed, options) {
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  const opts = options || {};
  const meta = getTemplateMeta(opts.template);
  const redact = makeRedactor(opts);
  const includeThinking = opts.includeThinking !== false;
  const includeTools = opts.includeTools !== false;
  const brandPromo = opts.brandPromo !== false;
  const stats = data.stats || {};
  const turns = Array.isArray(data.turns) ? data.turns : [];
  const toolCallTotal = turns.reduce((sum, turn) => sum + (Array.isArray(turn.tools) ? turn.tools.length : 0), 0);

  const metaItem = (key, value) => value
    ? '<span class="wd-meta-item"><span class="wd-meta-key">' + escapeHtml(key) + '</span><span class="wd-meta-val">' + escapeHtml(value) + '</span></span>'
    : '';

  let masthead = '';
  if (brandPromo) {
    masthead = '<header class="wd-masthead" id="top"><div class="wd-brand-lockup"><span class="wd-brand-mark">'
      + buildBrandLogoSvg(meta.id, 30) + '</span><div><div class="wd-brand-name">WorkDaddy</div><div class="wd-brand-kicker">'
      + escapeHtml(meta.name) + ' · ' + escapeHtml(meta.nameEn) + '</div></div></div><div class="wd-issue">EDITION '
      + String(meta.previewOrder).padStart(2, '0') + ' / 04 · SESSION ARCHIVE</div></header>';
  }

  const metaStrip = [
    data.model ? metaItem('模型 Model', redact(data.model)) : '',
    data.sessionId ? metaItem('会话 ID', redact(data.sessionId)) : '',
    data.startedAt ? metaItem('开始', formatTimestamp(data.startedAt)) : '',
    data.endedAt ? metaItem('结束', formatTimestamp(data.endedAt)) : '',
    metaItem('输入 Tokens', formatInt(stats.inputTokens)),
    metaItem('输出 Tokens', formatInt(stats.outputTokens)),
    metaItem('缓存读取', formatInt(stats.cacheReadTokens)),
    metaItem('模型调用', formatInt(stats.calls)),
  ].join('');

  const hero = '<section class="wd-hero">'
    + '<p class="wd-eyebrow">' + escapeHtml(meta.nameEn) + ' · Single-File Session Archive</p>'
    + '<h1 class="wd-title">' + escapeHtml(redact(data.title || '未命名会话')) + '</h1>'
    + '<p class="wd-tagline">' + escapeHtml(meta.tagline) + '</p>'
    + '<div class="wd-meta-strip">' + metaStrip + '</div>'
    + '<div class="wd-stats">'
    + '<div class="wd-stat"><span class="wd-stat-label">消息条目 / Entries</span><span class="wd-stat-value">' + formatInt(stats.turns != null ? stats.turns : turns.length) + '</span></div>'
    + '<div class="wd-stat"><span class="wd-stat-label">Token 总量 / Total</span><span class="wd-stat-value">' + formatInt(stats.totalTokens) + '</span></div>'
    + '<div class="wd-stat"><span class="wd-stat-label">缓存命中率 / Cache Hit</span><span class="wd-stat-value">' + formatPercent(stats.hitRate) + '</span></div>'
    + '<div class="wd-stat"><span class="wd-stat-label">工具调用 / Tool Calls</span><span class="wd-stat-value">' + formatInt(toolCallTotal) + '</span></div>'
    + '</div></section>';

  const toolbar = '<div class="wd-toolbar no-print" role="group" aria-label="导出文档工具栏">'
    + '<button type="button" class="wd-btn" data-wd-action="expand">展开全部折叠块</button>'
    + '<button type="button" class="wd-btn" data-wd-action="collapse">收起全部折叠块</button>'
    + '<button type="button" class="wd-btn" data-wd-action="print">打印 / 存为 PDF</button>'
    + '</div>';

  const turnsHtml = turns.map((turn) => {
    const num = String(turn.index || 0).padStart(2, '0');
    const isUser = turn.role === 'user';
    const roleClass = isUser ? 'wd-role-user' : 'wd-role-assistant';
    const roleLabel = isUser ? '用户 Prompt' : '助手 Response';
    let body = '<header class="wd-turn-head"><span class="wd-role-badge">' + roleLabel + '</span><span class="wd-turn-head-spacer"></span>';
    if (turn.model) body += '<span class="wd-turn-model">' + escapeHtml(redact(turn.model)) + '</span>';
    if (turn.timestamp) body += '<span class="wd-turn-time">' + escapeHtml(formatTimestamp(turn.timestamp)) + '</span>';
    body += '</header>';

    if (turn.text && turn.text.trim()) {
      body += '<div class="wd-prose">' + renderMarkdownToHtml(redact(turn.text.trim())) + '</div>';
    }
    if (includeThinking && turn.thinking && turn.thinking.trim()) {
      body += '<details class="wd-fold wd-thinking-fold"' + (opts.openThinking === true ? ' open' : '')
        + '><summary><span>思考过程 / Reasoning</span><span class="wd-summary-count">'
        + escapeHtml(formatInt(turn.thinking.length)) + ' 字符</span></summary><div class="wd-fold-content wd-prose">'
        + renderMarkdownToHtml(redact(turn.thinking.trim())) + '</div></details>';
    }
    if (includeTools && Array.isArray(turn.tools) && turn.tools.length) {
      body += renderToolSectionHtml(turn.tools, redact);
    }
    if (Array.isArray(turn.filesChanged) && turn.filesChanged.length) {
      body += '<div class="wd-files"><span class="wd-files-label">文件变更</span>'
        + turn.filesChanged.map((file) => '<span class="wd-file-chip">' + escapeHtml(redact(file)) + '</span>').join('') + '</div>';
    }
    if (turn.usage) {
      body += '<footer class="wd-turn-usage"><span>输入 ' + formatInt(turn.usage.input) + '</span><span>输出 '
        + formatInt(turn.usage.output) + '</span><span>缓存读取 ' + formatInt(turn.usage.cacheRead) + '</span></footer>';
    }

    return '<article class="wd-turn ' + roleClass + '" id="turn-' + escapeHtml(turn.index || 0) + '">'
      + '<div class="wd-turn-gutter"><span class="wd-turn-index">' + num + '</span><span class="wd-turn-gutter-role">'
      + (isUser ? 'User' : 'Agent') + '</span></div><div class="wd-turn-body">' + body + '</div></article>';
  }).join('\n');

  let colophon = '';
  if (brandPromo) {
    colophon = '<footer class="wd-colophon"><div class="wd-colophon-brand"><span class="wd-brand-mark">'
      + buildBrandLogoSvg(meta.id, 26) + '</span><div><div class="wd-colophon-title">WorkDaddy · 会话单文件导出引擎</div>'
      + '<div class="wd-colophon-sub">本地生成 · 零外部依赖 · 为 WorkBuddy 会话留下长期可读的纸质与数字档案</div></div></div>'
      + '<a class="wd-colophon-link" href="' + REPO_URL + '" target="_blank" rel="noopener noreferrer">github.com/Ghost64847/WorkDaddy</a></footer>';
  }

  return '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<meta name="referrer" content="no-referrer">\n'
    + '<title>' + escapeHtml(redact(data.title || '未命名会话')) + ' · ' + escapeHtml(meta.name) + ' · WorkDaddy</title>\n'
    + '<style>\n' + buildTemplateCss(meta.id) + '\n</style>\n</head>\n'
    + '<body class="wd-export wd-tpl-' + meta.id + '">\n'
    + masthead + '\n<main class="wd-sheet">\n' + hero + '\n' + toolbar + '\n'
    + '<section class="wd-turns">\n' + turnsHtml + '\n</section>\n</main>\n'
    + colophon + '\n<script>\n' + CLIENT_JS + '\n</script>\n</body>\n</html>\n';
}

function exportSessionJson(parsed, options) {
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  const opts = options || {};
  const redact = makeRedactor(opts);
  const includeThinking = opts.includeThinking !== false;
  const includeTools = opts.includeTools !== false;
  const out = {
    title: redact(data.title || '未命名会话'),
    sessionId: redact(data.sessionId || ''),
    model: redact(data.model || ''),
    startedAt: data.startedAt || null,
    endedAt: data.endedAt || null,
    stats: { ...(data.stats || {}) },
    parseErrors: Number(data.parseErrors) || 0,
    turns: (Array.isArray(data.turns) ? data.turns : []).map((turn) => ({
      index: turn.index,
      role: turn.role === 'user' ? 'user' : 'assistant',
      timestamp: turn.timestamp || null,
      model: redact(turn.model || ''),
      text: redact(turn.text || ''),
      thinking: includeThinking ? redact(turn.thinking || '') : '',
      tools: includeTools ? (Array.isArray(turn.tools) ? turn.tools : []).map((tool) => ({
        name: redact(tool.name || ''),
        argsPreview: redact(tool.argsPreview || ''),
        status: tool.status || 'pending',
        outputPreview: redact(tool.outputPreview || ''),
      })) : [],
      filesChanged: (Array.isArray(turn.filesChanged) ? turn.filesChanged : []).map((file) => redact(file)),
      usage: turn.usage ? { input: turn.usage.input, output: turn.usage.output, cacheRead: turn.usage.cacheRead } : null,
    })),
  };
  return JSON.stringify(out, null, 2);
}

function filterParsedTurns(parsed, selectedIndices) {
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  if (selectedIndices === undefined || selectedIndices === null || selectedIndices === '*') {
    return data;
  }
  const allTurns = Array.isArray(data.turns) ? data.turns : [];
  const keepSet = new Set(
    (Array.isArray(selectedIndices) ? selectedIndices : [...selectedIndices])
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  const filteredTurns = allTurns.filter((t) => keepSet.has(Number(t && t.index)));
  if (filteredTurns.length === allTurns.length) return data;

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let usageTurns = 0;
  let firstMs = 0;
  let lastMs = 0;
  for (const t of filteredTurns) {
    if (t && t.usage) {
      usageTurns += 1;
      inputTokens += Number(t.usage.input) || 0;
      outputTokens += Number(t.usage.output) || 0;
      cacheReadTokens += Number(t.usage.cacheRead) || 0;
    }
    const ms = normalizeTimestamp(t && t.timestamp);
    if (ms) {
      if (!firstMs || ms < firstMs) firstMs = ms;
      if (!lastMs || ms > lastMs) lastMs = ms;
    }
  }
  const totalTokens = inputTokens + outputTokens;
  const hitRate = inputTokens > 0
    ? Math.round((Math.min(cacheReadTokens, inputTokens) / inputTokens) * 1000) / 10
    : 0;
  return {
    ...data,
    startedAt: firstMs ? new Date(firstMs).toISOString() : '',
    endedAt: lastMs ? new Date(lastMs).toISOString() : '',
    stats: {
      ...(data.stats || {}),
      turns: filteredTurns.length,
      calls: usageTurns,
      totalTokens,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      hitRate,
    },
    turns: filteredTurns,
  };
}

function summarizeParsedTurns(parsed) {
  const turns = Array.isArray(parsed && parsed.turns) ? parsed.turns : [];
  return turns.map((t, idx) => {
    const rawText = String((t && t.text) || '').replace(/\s+/g, ' ').trim();
    const fallback = t && Array.isArray(t.tools) && t.tools.length
      ? `[工具调用: ${t.tools.slice(0, 3).map((x) => x.name || 'tool').join(', ')}]`
      : (t && t.thinking ? '[思考内容]' : '（无正文）');
    const source = rawText || fallback;
    const preview = source.length > 96 ? source.slice(0, 96) + '…' : source;
    return {
      index: Number(t && t.index) || (idx + 1),
      role: (t && t.role) === 'user' ? 'user' : 'assistant',
      timestamp: (t && t.timestamp) || '',
      preview,
      chars: String((t && t.text) || '').length,
      hasThinking: Boolean(t && t.thinking && String(t.thinking).trim()),
      toolCount: Array.isArray(t && t.tools) ? t.tools.length : 0,
    };
  });
}

module.exports = {
  redactText,
  sanitizeTranscriptText,
  parseWorkBuddyTranscript,
  filterParsedTurns,
  summarizeParsedTurns,
  exportSessionMarkdown,
  exportSessionHtml,
  exportSessionJson,
};
