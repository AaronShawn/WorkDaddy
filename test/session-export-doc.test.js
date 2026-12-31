'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  EXPORT_TEMPLATES,
  PRINT_TEMPLATES,
  getTemplateMeta,
  buildTemplateCss,
  buildBrandLogoSvg,
} = require('../scripts/session-export-templates');
const {
  redactText,
  sanitizeTranscriptText,
  parseWorkBuddyTranscript,
  filterParsedTurns,
  summarizeParsedTurns,
  exportSessionMarkdown,
  exportSessionHtml,
  exportSessionJson,
} = require('../scripts/session-export-doc');
const { buildSampleJsonl } = require('../scripts/render-export-previews');

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-session-export-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} });
  return dir;
}

function sampleParsed() {
  return parseWorkBuddyTranscript(buildSampleJsonl(), { title: 'SQLite 增量索引器性能优化实战' });
}

const FAKE_SK = 'sk-test1234567890abcdef123456';

test('EXPORT_TEMPLATES exposes 4 distinct themes with metadata, palette and logo', () => {
  assert.equal(EXPORT_TEMPLATES.length, 4);
  assert.deepEqual(EXPORT_TEMPLATES.map((t) => t.id), [
    'obsidian-editorial', 'matcha-parchment', 'aurora-glass', 'swiss-minimal',
  ]);
  const expectedPalette = {
    'obsidian-editorial': { bg: '#0f1117', surface: '#171a23', accent: '#d4af6a' },
    'matcha-parchment': { bg: '#f4f7ef', surface: '#fbfdf8', accent: '#3b6d11' },
    'aurora-glass': { bg: '#0d1021' },
    'swiss-minimal': { bg: '#ffffff', text: '#111111', accent: '#16a34a' },
  };
  const seenOrder = new Set();
  for (const tpl of EXPORT_TEMPLATES) {
    assert.ok(tpl.name && tpl.nameEn && tpl.tagline);
    assert.ok(!seenOrder.has(tpl.previewOrder));
    seenOrder.add(tpl.previewOrder);
    const meta = getTemplateMeta(tpl.id);
    assert.equal(meta.id, tpl.id);
    for (const [k, hex] of Object.entries(expectedPalette[tpl.id])) {
      assert.equal(meta.palette[k], hex);
    }
    const css = buildTemplateCss(tpl.id);
    assert.ok(css.includes(tpl.palette.bg));
    assert.ok(css.includes('@media print'));
    assert.ok(css.includes('@media (max-width: 760px)'));
    assert.ok(css.includes('details') && css.includes('summary'));
    assert.ok(css.includes('.wd-tool-chip') && css.includes('.wd-code') && css.includes('.wd-colophon'));
    assert.ok(!/@import\s|url\(\s*['"]?https?:/i.test(css), 'CSS must not load remote assets');
    const logo = buildBrandLogoSvg(tpl.id, 99);
    assert.ok(logo.startsWith('<svg ') && logo.endsWith('</svg>'));
    assert.ok(logo.includes('width="40"') && logo.includes('height="40"'));
  }
  assert.equal(getTemplateMeta('does-not-exist').id, 'matcha-print');
  assert.equal(getTemplateMeta().id, 'matcha-print');
});

test('redactText strips all major credential families and reports count', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456789';
  const input = [
    'Authorization: Bearer abcdef1234567890.token-value',
    'openai=' + FAKE_SK,
    'proj=sk-proj-AbCdEf0123456789xyz',
    'gh=ghp_' + 'a1'.repeat(18),
    'pat=github_pat_' + 'B2'.repeat(20),
    'gho=gho_' + 'c3'.repeat(18),
    'aws=AKIAIOSFODNN7EXAMPLE',
    'gcp=AIzaSyA-1234567890abcdefghijklmnopqrstuv',
    'slack=xoxb-123456789012-abcdefghijkl',
    'jwt=' + jwt,
  ].join(' | ');
  const result = redactText(input);
  assert.ok(result.count >= 10, 'expected at least 10 redactions, got ' + result.count);
  for (const secret of [FAKE_SK, 'ghp_', 'github_pat_', 'AKIAIOSFODNN7EXAMPLE', 'AIzaSyA', 'xoxb-123456', jwt, 'abcdef1234567890']) {
    assert.ok(!result.text.includes(secret), 'leaked ' + secret);
  }
  assert.ok(result.text.includes('Bearer [REDACTED]'));
});

test('redactText handles key/value assignments and optional path & contact masking', () => {
  const text = 'password="pa$$w0rd!" api_key: sk_live_9876543210abcd secret=superSecret99 empty_token=""';
  const res = redactText(text);
  assert.ok(!res.text.includes('pa$$w0rd!'));
  assert.ok(!res.text.includes('sk_live_9876543210abcd'));
  assert.ok(!res.text.includes('superSecret99'));

  const paths = 'C:\\Users\\zhangsan\\proj\\a.js and /Users/lisi/code and /home/wangwu/x';
  assert.equal(redactText(paths).text, paths, 'paths stay intact unless maskPaths is true');
  const masked = redactText(paths, { maskPaths: true });
  assert.ok(masked.text.includes('C:\\Users\\<user>\\proj\\a.js'));
  assert.ok(masked.text.includes('/Users/<user>/code'));
  assert.ok(masked.text.includes('/home/<user>/x'));
  assert.ok(!masked.text.includes('zhangsan') && !masked.text.includes('lisi'));

  const contact = '联系 test.user+tag@example.com 或 13812345678';
  assert.equal(redactText(contact).text, contact);
  const maskedContact = redactText(contact, { maskContacts: true });
  assert.ok(!maskedContact.text.includes('test.user@example.com') && !maskedContact.text.includes('13812345678'));
});

test('parseWorkBuddyTranscript reads JSONL files, skips bad lines and aggregates stats', (t) => {
  const dir = makeTempDir(t);
  const file = path.join(dir, 'sess-123.jsonl');
  const T0 = Date.UTC(2026, 11, 1, 8, 0, 0);
  const records = [
    { type: 'message', role: 'user', sessionId: 'sess-123', timestamp: T0, content: [{ type: 'text', text: '<system-reminder>ctx</system-reminder><user_query>第一问：怎么提速？</user_query>' }] },
    { type: 'reasoning', timestamp: T0 + 1000, rawContent: [{ type: 'reasoning_text', text: '思考 A' }] },
    { type: 'function_call', name: 'Read', call_id: 'tc1', arguments: '{"file_path":"a.js"}', timestamp: T0 + 2000, providerData: { model: 'demo-model' } },
    { type: 'function_call_result', call_id: 'tc1', output: [{ text: 'file body' }], timestamp: T0 + 3000 },
    { type: 'message', role: 'assistant', timestamp: T0 + 4000, message: { usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 600 } }, content: [{ type: 'text', text: '结论：加索引。' }], turnFileChanges: ['a.js'] },
  ];
  const raw = records.map((r) => JSON.stringify(r)).join('\n') + '\n{broken json line\nnot json noise\n' + JSON.stringify(records[4]) + '\n';
  fs.writeFileSync(file, '﻿' + raw, 'utf8');
  const parsed = parseWorkBuddyTranscript(file);
  assert.equal(parsed.sessionId, 'sess-123');
  assert.equal(parsed.title, '第一问：怎么提速？');
  assert.equal(parsed.model, 'demo-model');
  assert.equal(parsed.parseErrors, 1, 'exact duplicate line is skipped by usage dedupe, bad json counted once');
  assert.equal(parsed.turns.length, 2);
  const [u, a] = parsed.turns;
  assert.equal(u.role, 'user');
  assert.equal(u.text, '第一问：怎么提速？');
  assert.equal(a.role, 'assistant');
  assert.equal(a.text, '结论：加索引。', 'exact duplicate assistant line must not duplicate body text');
  assert.equal(a.thinking, '思考 A');
  assert.deepEqual(a.tools, [{ name: 'Read', argsPreview: '{"file_path":"a.js"}', status: 'success', outputPreview: 'file body' }]);
  assert.deepEqual(a.filesChanged, ['a.js']);
  assert.deepEqual(a.usage, { input: 1000, output: 200, cacheRead: 600 });
  assert.equal(parsed.stats.inputTokens, 1000, 'duplicate identical usage line must not inflate totals');
  assert.equal(parsed.stats.totalTokens, 1200);
  assert.equal(parsed.stats.cacheReadTokens, 600);
  assert.equal(parsed.stats.hitRate, 60);
  assert.equal(parsed.startedAt, new Date(T0).toISOString());
  assert.equal(parsed.endedAt, new Date(T0 + 4000).toISOString());
});

test('parseWorkBuddyTranscript handles Anthropic tool_use/tool_result blocks and error flags', () => {
  const rows = [
    { type: 'user', timestamp: 1760000000000, message: { role: 'user', content: [{ type: 'text', text: '跑测试' }] } },
    { type: 'assistant', timestamp: 1760000001000, message: { role: 'assistant', model: 'claude-test', content: [
      { type: 'thinking', thinking: '先看测试命令' },
      { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'npm test' } },
    ], usage: { input_tokens: 500, output_tokens: 50 } } },
    { type: 'user', timestamp: 1760000002000, message: { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: 'exit code 1' },
    ] } },
  ].map((r) => JSON.stringify(r)).join('\n');
  const p = parseWorkBuddyTranscript(rows);
  assert.equal(p.turns.length, 2, 'tool_result-only user row must not create empty user card');
  assert.equal(p.turns[1].thinking, '先看测试命令');
  assert.equal(p.turns[1].tools.length, 1);
  assert.equal(p.turns[1].tools[0].status, 'error');
  assert.equal(p.turns[1].tools[0].outputPreview, 'exit code 1');
  assert.equal(p.stats.calls, 1);
});

test('exportSessionMarkdown supports options and redacts secrets by default', () => {
  const parsed = sampleParsed();
  const md = exportSessionMarkdown(parsed, { template: 'swiss-minimal', maskPaths: true });
  assert.ok(md.startsWith('# SQLite 增量索引器性能优化实战'));
  assert.ok(md.includes('<details>') && md.includes('<summary>思考过程</summary>'));
  assert.ok(md.includes('```js') && md.includes('```sql'));
  assert.ok(!md.includes(FAKE_SK));
  assert.ok(md.includes('[REDACTED]'));
  assert.ok(!md.includes('C:\\Users\\demo\\'));
  assert.ok(md.includes('github.com/Ghost64847/WorkDaddy'));

  const minimal = exportSessionMarkdown(parsed, { includeThinking: false, includeTools: false, brandPromo: false });
  assert.ok(!minimal.includes('<summary>思考过程</summary>'));
  assert.ok(!minimal.includes('<summary>工具调用'));
  assert.ok(!minimal.includes('由 [WorkDaddy]('));

  const unredacted = exportSessionMarkdown(parsed, { redact: false });
  assert.ok(unredacted.includes(FAKE_SK));
  assert.ok(exportSessionMarkdown(parsed).includes('C:\\Users\\demo\\'), 'maskPaths defaults off');
});

test('exportSessionHtml builds self-contained pages for all 4 templates with strict escaping', () => {
  const base = sampleParsed();
  const hostile = {
    ...base,
    title: '<script>alert("title")</script>',
    model: 'model"onload="evil()',
    sessionId: 'sid<>&"\'',
    turns: base.turns.map((turn, idx) => idx === 0 ? {
      ...turn,
      text: [
        '<img src=x onerror=alert(1)> **粗体** *斜体* `a*b_input_tokens` 与 input_tokens 和 cache_read_input_tokens',
        '',
        '[官网](https://example.com/?a=1&b=2) [坏链](javascript:alert(1)) [相对](docs/a.md)',
        '',
        '### 小标题',
        '',
        '> 引用 **加粗**',
        '',
        '- 甲',
        '- 乙',
        '',
        '1. 第一',
        '2. 第二',
        '',
        '| 列 A | 列 B |',
        '|---|---|',
        '| 1 | 2 |',
        '',
        '```html',
        '<script>alert("</script>")</script>',
        '```',
      ].join('\n'),
      thinking: 'think <script>bad()</script>',
      tools: [{ name: 'Bash"<svg onload=1>', argsPreview: '{"cmd":"ls <a>"}', status: 'error', outputPreview: '<img src=x>' }],
      filesChanged: ['C:\\evil"><script>.js'],
    } : turn),
  };

  for (const tpl of EXPORT_TEMPLATES) {
    const html = exportSessionHtml(hostile, { template: tpl.id, maskPaths: false });
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.includes('class="wd-export wd-tpl-' + tpl.id + '"'));
    assert.ok(html.includes(tpl.palette.bg));
    assert.ok(html.includes('@media print') && html.includes('beforeprint'));
    assert.ok(html.includes('data-wd-action="expand"') && html.includes('data-wd-action="collapse"'));
    assert.ok(html.includes('https://github.com/Ghost64847/WorkDaddy'));
    assert.ok(html.includes('<svg ') && html.includes('</html>'));

    assert.ok(!/<script[^>]+\bsrc\s*=/i.test(html), 'no external scripts');
    assert.ok(!/<link\b/i.test(html), 'no external stylesheets');
    assert.ok(!/<img\b[^>]*\bsrc\s*=\s*["\']?(?!data:)/i.test(html), 'no external images');
    assert.ok(!/@import\s|url\(\s*['"]?https?:|fonts\.googleapis/i.test(html), 'no remote CSS/font urls');

    assert.ok(!html.includes('<script>alert("title")</script>'));
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
    assert.ok(!html.includes('<svg onload=1>'));
    assert.ok(!html.includes('href="javascript:') && !html.includes('href="docs/a.md'));
    assert.ok(html.includes('href="https://example.com/?a=1&amp;b=2"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(html.includes('<strong>粗体</strong>') && html.includes('<em>斜体</em>'));
    assert.ok(html.includes('<code>a*b_input_tokens</code>'));
    assert.ok(html.includes('input_tokens') && !html.includes('<em>tokens</em>'));
    assert.ok(html.includes('<blockquote>') && html.includes('<ul>') && html.includes('<ol>') && html.includes('<table>'));
    assert.ok(html.includes('<span class="wd-lang">html</span>') && html.includes('class="wd-copy-btn"'));
    assert.ok(html.includes('&lt;script&gt;alert(&quot;&lt;/script&gt;&quot;)&lt;/script&gt;'));
    assert.ok(html.includes('class="wd-fold wd-thinking-fold"') && html.includes('class="wd-fold wd-tools-fold"'));
    assert.ok(html.includes('class="wd-tool-status is-error"'));
  }
});

test('exportSessionHtml option toggles, fallback template and markdown rendering details', () => {
  const parsed = sampleParsed();
  const html = exportSessionHtml(parsed, { template: 'unknown-id', includeThinking: false, includeTools: false, brandPromo: false });
  assert.ok(html.includes('wd-tpl-matcha-print'));
  assert.ok(!html.includes('wd-thinking-fold') && !html.includes('wd-tools-fold'));
  assert.ok(!html.includes('<footer class="wd-colophon">'));
  assert.ok(!html.includes('class="wd-masthead"'));

  const md = exportSessionMarkdown(parsed, { template: 'obsidian-editorial' });
  assert.ok(md.includes('曜石刊物'));

  const fenceTurn = { ...parsed.turns[1], text: '', tools: [{ name: 'Bash', argsPreview: '{}', status: 'success', outputPreview: '```\ninner ``` fence\n```' }] };
  const fenceMd = exportSessionMarkdown({ ...parsed, turns: [fenceTurn] });
  assert.ok(fenceMd.includes('````'), 'fence length expands when content has backticks');
});

test('exportSessionJson returns parseable redacted structure respecting options', () => {
  const parsed = sampleParsed();
  const jsonText = exportSessionJson(parsed, { maskPaths: true, includeThinking: false, includeTools: false });
  const obj = JSON.parse(jsonText);
  assert.equal(obj.title, 'SQLite 增量索引器性能优化实战');
  assert.ok(Array.isArray(obj.turns) && obj.turns.length === parsed.turns.length);
  assert.equal(obj.turns[1].thinking, '');
  assert.deepEqual(obj.turns[1].tools, []);
  assert.ok(!jsonText.includes(FAKE_SK));
  assert.ok(jsonText.includes('[REDACTED]'));
});

test('render-export-previews CLI writes 4 non-empty redacted preview HTML files', (t) => {
  const dir = makeTempDir(t);
  const outDir = path.join(dir, 'previews');
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'render-export-previews.js'), outDir], { encoding: 'utf8' });
  for (const tpl of EXPORT_TEMPLATES) {
    const file = path.join(outDir, tpl.id + '.html');
    assert.ok(fs.existsSync(file));
    const html = fs.readFileSync(file, 'utf8');
    assert.ok(html.length > 15000, tpl.id + ' should be a full showcase document');
    assert.ok(html.endsWith('</html>\n'));
    assert.ok(!html.includes(FAKE_SK), tpl.id + ' leaked fake token');
    assert.ok(html.includes('[REDACTED]'));
    assert.ok(!html.includes('C:\\Users\\demo\\'), tpl.id + ' leaked local username');
  }
});

test('sanitizeTranscriptText converts teammate-message into clean Markdown without protocol tags', () => {
  const raw = '<teammate-message teammate_id="general-purpose-1" summary="Skill 评审">正文内容</teammate-message>';
  const clean = sanitizeTranscriptText(raw);
  assert.ok(clean.startsWith('> **子代理消息（general-purpose-1）**：Skill 评审'));
  assert.ok(clean.includes('正文内容'));
  assert.ok(!clean.includes('<teammate-message'));

  const rows = [
    JSON.stringify({ role: 'user', timestamp: Date.UTC(2026, 9, 13, 1, 31, 47), content: raw }),
    JSON.stringify({ role: 'assistant', content: '收到回复' }),
  ].join('\n');
  const parsed = parseWorkBuddyTranscript(rows);
  assert.equal(parsed.title, 'Skill 评审');
  assert.ok(!parsed.title.includes('<teammate-message'));
  const md = exportSessionMarkdown(parsed);
  const html = exportSessionHtml(parsed, { template: 'clean-print' });
  for (const output of [parsed.turns[0].text, md, html]) {
    assert.ok(!output.includes('<teammate-message'));
    assert.ok(output.includes('正文内容'));
  }
  assert.ok(html.includes('子代理消息（general-purpose-1）'));
  assert.ok(!md.includes('UTC'), 'timestamps use local time without UTC suffix');
  const expectedDate = new Date(Date.UTC(2026, 9, 13, 1, 31, 47));
  const pad = (n) => String(n).padStart(2, '0');
  const localStamp = expectedDate.getFullYear() + '-' + pad(expectedDate.getMonth() + 1) + '-' + pad(expectedDate.getDate())
    + ' ' + pad(expectedDate.getHours()) + ':' + pad(expectedDate.getMinutes()) + ':' + pad(expectedDate.getSeconds());
  assert.ok(md.includes(localStamp));
});

test('sanitizeTranscriptText strips protocol context, unwraps user_query and skips reminder-only turns', () => {
  const tags = [
    'system-reminder', 'cb_summary', 'conversation_history_summary', 'memory_and_skills_reminder',
    'project_context', 'project_layout', 'user_info', 'identity_context', 'product_identity',
    'tone_and_style', 'user_custom_instructions', 'connector-status', 'current_time', 'craft_mode',
  ];
  const wrapped = tags.map((tag) => '<' + tag + ' data-x="1">机密上下文 ' + tag + '</' + tag + '>').join('\n');
  const clean = sanitizeTranscriptText(wrapped + '\n\n\n\n<user_query>真正的问题</user_query>\n</user_query>');
  assert.equal(clean, '真正的问题');
  assert.ok(!/\n{3,}/.test(sanitizeTranscriptText('甲\n\n\n\n\n乙')));

  const truncated = sanitizeTranscriptText('<teammate-message teammate_id="general-purpose-1');
  assert.ok(!truncated.includes('<teammate-message') && !truncated.includes('general-purpose-1"') && truncated.includes('general-purpose-1'));

  const rows = [
    JSON.stringify({ role: 'user', content: '<system-reminder>仅系统提醒</system-reminder>' }),
    JSON.stringify({ role: 'user', content: '<system-reminder>忽略提醒</system-reminder><user_query>真正的问题</user_query>' }),
  ].join('\n');
  const parsed = parseWorkBuddyTranscript(rows);
  assert.equal(parsed.turns.length, 1);
  assert.equal(parsed.turns[0].text, '真正的问题');
  assert.equal(parsed.title, '真正的问题');
});

test('sanitizeTranscriptText preserves protocol examples inside fenced code and inline backticks', () => {
  const fenced = [
    '```html',
    '<system-reminder>代码示例不能被删</system-reminder>',
    '<teammate-message teammate_id="demo">示例</teammate-message>',
    '```',
  ].join('\n');
  const inline = '`<user_query>行内示例</user_query>`';
  const clean = sanitizeTranscriptText('<system-reminder>外部提醒</system-reminder>\n\n' + fenced + '\n\n' + inline + '\n\n<user_query>外部问题</user_query>');
  assert.ok(clean.includes(fenced), 'fenced code stays byte-for-byte intact');
  assert.ok(clean.includes(inline), 'inline code stays intact');
  assert.ok(clean.includes('外部问题'));
  assert.ok(!clean.includes('外部提醒'));

  const parsed = parseWorkBuddyTranscript(JSON.stringify({ role: 'user', content: fenced + '\n\n真正提问' }));
  assert.ok(parsed.turns[0].text.includes('<system-reminder>代码示例不能被删</system-reminder>'));
});

test('parseWorkBuddyTranscript prefers options.title over metadata and derived titles', () => {
  const rows = [
    JSON.stringify({ type: 'session_meta', title: '元数据标题' }),
    JSON.stringify({ role: 'user', content: '<user_query>回退标题</user_query>' }),
  ].join('\n');
  assert.equal(parseWorkBuddyTranscript(rows, { title: '官方数据库标题' }).title, '官方数据库标题');
  assert.equal(parseWorkBuddyTranscript(rows, { title: '#1 官方优先级' }).title, '#1 官方优先级');
  assert.equal(parseWorkBuddyTranscript(rows, { title: '  ' }).title, '元数据标题');
  const dirtyMeta = parseWorkBuddyTranscript([
    JSON.stringify({ title: '<teammate-message teammate_id="general-purpose-1' }),
    JSON.stringify({ role: 'user', content: '干净回退' }),
  ].join('\n'));
  assert.ok(!dirtyMeta.title.includes('<teammate-message'));
});

test('PRINT_TEMPLATES exposes clean-print, matcha-print and academic with clean print CSS', () => {
  assert.deepEqual(PRINT_TEMPLATES.map((t) => t.id), ['clean-print', 'matcha-print', 'academic']);
  assert.deepEqual(EXPORT_TEMPLATES.map((t) => t.id), [
    'obsidian-editorial', 'matcha-parchment', 'aurora-glass', 'swiss-minimal',
  ]);
  assert.equal(getTemplateMeta('unknown-template').id, 'matcha-print');
  const parsed = sampleParsed();
  for (const tpl of PRINT_TEMPLATES) {
    const meta = getTemplateMeta(tpl.id);
    assert.equal(meta.id, tpl.id);
    assert.ok(meta.name && meta.nameEn && meta.tagline);
    const css = buildTemplateCss(tpl.id);
    assert.ok(css.includes('#ffffff'));
    assert.ok(css.includes('@media print'));
    assert.ok(css.includes('.wd-turn') && css.includes('.wd-code'));
    assert.ok(!/@import\s|url\(\s*['"]?https?:/i.test(css));
    const html = exportSessionHtml(parsed, { template: tpl.id });
    assert.ok(html.includes('wd-tpl-' + tpl.id));
    assert.ok(html.includes(css.trim()));
  }
  assert.ok(getTemplateMeta('clean-print').palette.accent === '#16a34a');
  assert.ok(buildTemplateCss('clean-print').includes('#111827') && buildTemplateCss('clean-print').includes('#16a34a'));
  assert.ok(buildTemplateCss('matcha-print').includes('#f3f7ee') && buildTemplateCss('matcha-print').includes('#3b6d11'));
  assert.ok(buildTemplateCss('academic').includes('serif') && buildTemplateCss('academic').includes('border'));
});

test('redactText masks JSON quoted credentials, escaped Windows paths, and preserves maskPaths when redact=false', () => {
  const jsonPayload = '{"password":"mySuperSecret","api_key":"abc123456","path":"C:\\\\Users\\\\alice\\\\secret.txt"}';
  const r = redactText(jsonPayload, { maskPaths: true });
  assert.ok(!r.text.includes('mySuperSecret'));
  assert.ok(!r.text.includes('abc123456'));
  assert.ok(!r.text.includes('alice'));
  assert.ok(r.text.includes('<user>'));
});

test('applyToolResult does not steal another tool call when explicit call_id is unmatched', () => {
  const jsonl = [
    JSON.stringify({ type: 'function_call', name: 'Read', call_id: 'call_real_1', arguments: '{}' }),
    JSON.stringify({ type: 'function_call_result', call_id: 'call_orphan_999', output: 'orphan output', is_error: true }),
  ].join('\n');
  const parsed = parseWorkBuddyTranscript(jsonl);
  const readTool = parsed.turns[0].tools.find((t) => t.name === 'Read');
  assert.equal(readTool.status, 'pending');
  assert.equal(readTool.outputPreview, '');
});

test('HTML table parser preserves escaped pipes and pipes inside inline code', () => {
  const parsed = {
    ...sampleParsed(),
    turns: [{
      index: 1,
      role: 'assistant',
      timestamp: '2026-10-13T10:00:00.000Z',
      text: '| 表达式 | 说明 |\n| :--- | :--- |\n| `a | b` | 或运算 |\n| x \\| y | 转义 |',
      thinking: '',
      tools: [],
      filesChanged: [],
    }],
  };
  const html = exportSessionHtml(parsed, { template: 'matcha-print' });
  assert.ok(html.includes('或运算'));
  assert.ok(html.includes('x | y'));
  assert.ok(html.includes('转义'));
});

test('summarizeParsedTurns and filterParsedTurns support selective export and recompute stats', () => {
  const full = {
    ...sampleParsed(),
    turns: [
      { index: 1, role: 'user', timestamp: '2026-12-01T08:00:00.000Z', text: '第一问：什么是增量索引？', thinking: '', tools: [] },
      { index: 2, role: 'assistant', timestamp: '2026-12-01T08:01:00.000Z', text: '按偏移量只读新行。', thinking: '思', tools: [{ name: 'Read', status: 'success' }], usage: { input: 1000, output: 200, cacheRead: 600 } },
      { index: 3, role: 'user', timestamp: '2026-12-01T08:02:00.000Z', text: '第二问：半行怎么办？', thinking: '', tools: [] },
      { index: 4, role: 'assistant', timestamp: '2026-12-01T08:03:00.000Z', text: '不推进偏移，等下次换行。', thinking: '', tools: [], usage: { input: 500, output: 100, cacheRead: 100 } },
    ],
  };
  const summary = summarizeParsedTurns(full);
  assert.equal(summary.length, 4);
  assert.equal(summary[1].hasThinking, true);
  assert.equal(summary[1].toolCount, 1);
  assert.ok(summary[0].preview.includes('第一问'));

  const picked = filterParsedTurns(full, [3, 4]);
  assert.deepEqual(picked.turns.map((t) => t.index), [3, 4]);
  assert.equal(picked.stats.turns, 2);
  assert.equal(picked.stats.inputTokens, 500);
  assert.equal(picked.stats.outputTokens, 100);
  assert.equal(picked.stats.totalTokens, 600);
  assert.equal(picked.stats.hitRate, 20);
  assert.equal(picked.startedAt, '2026-12-01T08:02:00.000Z');
  assert.equal(picked.endedAt, '2026-12-01T08:03:00.000Z');

  assert.equal(filterParsedTurns(full, undefined), full);
  assert.equal(filterParsedTurns(full, '*'), full);
  assert.equal(filterParsedTurns(full, []).turns.length, 0);
});

test('parseWorkBuddyTranscript parses WorkBuddy 5.13 input_text, output_text, camelCase callId and ai-title', () => {
  const jsonl = [
    JSON.stringify({ type: 'ai-title', aiTitle: '新格式标题验证' }),
    JSON.stringify({ type: 'message', role: 'user', timestamp: 1735540000000, content: [{ type: 'input_text', text: '<system-reminder>sys</system-reminder>' }, { type: 'input_text', text: '<user_query>帮我检查一下导出</user_query>' }] }),
    JSON.stringify({ type: 'function_call', callId: 'call_wb_1', name: 'Read', arguments: '{"file":"a.js"}', timestamp: 1735540001000 }),
    JSON.stringify({ type: 'function_call_result', callId: 'call_wb_1', name: 'Read', status: 'completed', output: 'ok body', timestamp: 1735540002000 }),
    JSON.stringify({ type: 'message', role: 'assistant', timestamp: 1735540003000, content: [{ type: 'output_text', text: '已经修复完成。' }] }),
    JSON.stringify({ type: 'acp-terminal-state', stopReason: 'end_turn' }),
    JSON.stringify({ type: 'context-usage', contextTokens: 12000 }),
  ].join('\n');
  const parsed = parseWorkBuddyTranscript(jsonl);
  assert.equal(parsed.title, '新格式标题验证');
  assert.equal(parsed.turns.length, 2);
  assert.equal(parsed.turns[0].role, 'user');
  assert.equal(parsed.turns[0].text, '帮我检查一下导出');
  assert.equal(parsed.turns[1].role, 'assistant');
  assert.equal(parsed.turns[1].text, '已经修复完成。');
  assert.equal(parsed.turns[1].tools[0].status, 'success');
  assert.equal(parsed.turns[1].tools[0].outputPreview, 'ok body');
});
