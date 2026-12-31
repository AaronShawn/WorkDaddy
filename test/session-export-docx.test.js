'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { DOCX_TEMPLATES, buildSessionDocxBuffer } = require('../scripts/session-export-docx');

const REQUIRED_XML = [
  '[Content_Types].xml',
  '_rels/.rels',
  'word/document.xml',
  'word/_rels/document.xml.rels',
  'word/styles.xml',
  'word/footer1.xml',
];

const FAKE_SK = 'sk-test1234567890abcdef123456';

function sampleParsed(overrides) {
  return {
    title: 'SQLite 增量索引器性能优化实战',
    sessionId: 'sess-1234567890',
    model: 'claude-sonnet-4',
    startedAt: '2026-08-20T08:00:00.000Z',
    endedAt: '2026-08-20T09:30:00.000Z',
    stats: {
      turns: 4,
      calls: 6,
      totalTokens: 12345,
      inputTokens: 10000,
      outputTokens: 2345,
      cacheReadTokens: 5000,
      hitRate: 50,
    },
    turns: [
      {
        index: 1,
        role: 'user',
        timestamp: '2026-08-20T08:00:00.000Z',
        model: 'claude-sonnet-4',
        text: '帮我优化 SQLite 批量写入，并解释原因。',
        thinking: '',
        tools: [],
        filesChanged: [],
        usage: null,
      },
      {
        index: 2,
        role: 'assistant',
        timestamp: '2026-08-20T08:01:00.000Z',
        model: 'claude-sonnet-4',
        text: [
          '# 优化思路',
          '',
          '使用 **事务批处理** 与 `PRAGMA synchronous = NORMAL`。',
          '',
          '> 注意：务必在 **WAL** 模式下测试。',
          '',
          '- 批量写入',
          '- 复用 Prepared Statement',
          '',
          '1. 开启事务',
          '2. 分批提交',
          '',
          '```js',
          'db.exec("BEGIN");',
          'db.exec("COMMIT");',
          '```',
          '',
          '| 方案 | 耗时 | 备注 |',
          '| --- | --- | --- |',
          '| 单条插入 | 1200ms | 基线 |',
          '| 事务批插入 | 80ms | 推荐 |',
        ].join('\n'),
        thinking: '先确认写入瓶颈在 fsync，再比较批大小。',
        tools: [
          {
            name: 'run_shell',
            argsPreview: '{\n  "cmd": "node bench.js"\n}',
            status: 'success',
            outputPreview: 'done in 80ms',
          },
          {
            name: 'write_file',
            argsPreview: '{ "path": "src/db.js" }',
            status: 'error',
            outputPreview: 'EACCES',
          },
        ],
        filesChanged: ['src/db.js', 'test/db.test.js'],
        usage: { input: 4000, output: 900, cacheRead: 2000 },
      },
      {
        index: 3,
        role: 'assistant',
        timestamp: '2026-08-20T08:20:00.000Z',
        model: 'claude-sonnet-4',
        text: '补充：缓存命中率提升明显。',
        thinking: '',
        tools: [],
        filesChanged: [],
        usage: null,
      },
      {
        index: 4,
        role: 'user',
        timestamp: '2026-08-20T08:30:00.000Z',
        model: 'claude-sonnet-4',
        text: '好的，谢谢。',
        thinking: '',
        tools: [],
        filesChanged: [],
        usage: null,
      },
    ],
    ...(overrides || {}),
  };
}

function readZip(buffer) {
  assert.equal(buffer.subarray(0, 4).toString('latin1'), 'PK\x03\x04', 'ZIP magic PK\\x03\\x04');
  const files = new Map();
  let offset = 0;
  while (offset + 4 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compSize = buffer.readUInt32LE(offset + 18);
    const uncompSize = buffer.readUInt32LE(offset + 22);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? zlib.inflateRawSync(compressed) : Buffer.from(compressed);
    assert.equal(data.length, uncompSize, name + ' uncompressed size');
    files.set(name, data);
    offset = dataStart + compSize;
  }
  assert.equal(buffer.readUInt32LE(offset), 0x02014b50, 'central directory header present');
  const eocd = buffer.subarray(buffer.length - 22);
  assert.equal(eocd.readUInt32LE(0), 0x06054b50, 'EOCD present');
  assert.equal(eocd.readUInt16LE(10), files.size, 'EOCD entry count matches');
  return files;
}

function assertWellFormedXml(xml, label) {
  assert.ok(xml.startsWith('<?xml '), label + ': XML declaration');
  const declEnd = xml.indexOf('?>');
  assert.ok(declEnd > 0, label + ': declaration closed');
  const stack = [];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^"'<>])*?)(\/?)>/g;
  let lastEnd = declEnd + 2;
  let match;
  tagRe.lastIndex = lastEnd;
  while ((match = tagRe.exec(xml)) !== null) {
    const between = xml.slice(lastEnd, match.index);
    assert.ok(!/[<>]/.test(between), label + ': raw angle bracket outside tag');
    assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9A-Fa-f]+);)/.test(between), label + ': unescaped ampersand in text');
    lastEnd = tagRe.lastIndex;
    const closing = match[1] === '/';
    const name = match[2];
    const selfClosing = match[4] === '/';
    if (closing) {
      assert.ok(stack.length > 0, label + ': unexpected closing tag ' + name);
      const open = stack.pop();
      assert.equal(open, name, label + ': mismatched closing tag ' + name + ' for ' + open);
    } else if (!selfClosing) {
      stack.push(name);
    }
  }
  assert.equal(xml.slice(lastEnd).trim(), '', label + ': no trailing content after root');
  assert.equal(stack.length, 0, label + ': all tags balanced (' + stack.join(',') + ')');
}

function docxText(buffer) {
  const files = readZip(buffer);
  const parts = {};
  for (const [name, data] of files) {
    parts[name] = data.toString('utf8');
    assertWellFormedXml(parts[name], name);
  }
  return parts;
}

test('DOCX_TEMPLATES exposes 3 print templates with metadata', () => {
  assert.equal(DOCX_TEMPLATES.length, 3);
  assert.deepEqual(DOCX_TEMPLATES.map((t) => t.id), ['clean-print', 'matcha-print', 'academic']);
  for (const tpl of DOCX_TEMPLATES) {
    assert.ok(tpl.name && tpl.nameEn && tpl.description);
  }
});

test('buildSessionDocxBuffer returns a valid docx ZIP with all 6 well-formed XML parts', () => {
  const buf = buildSessionDocxBuffer(sampleParsed(), {});
  assert.ok(Buffer.isBuffer(buf));
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'PK\x03\x04');
  const files = readZip(buf);
  for (const name of REQUIRED_XML) {
    assert.ok(files.has(name), 'missing ' + name);
  }
  for (const name of REQUIRED_XML) {
    const xml = files.get(name).toString('utf8');
    assertWellFormedXml(xml, name);
  }
  const doc = files.get('word/document.xml').toString('utf8');
  assert.ok(doc.includes('w:pgSz w:w="11906" w:h="16838"'));
  assert.ok(doc.includes('w:top="1080"') && doc.includes('w:left="1080"') && doc.includes('w:right="1080"') && doc.includes('w:bottom="1080"'));
  assert.ok(doc.includes('Microsoft YaHei'));
  assert.ok(doc.includes('Segoe UI'));
  const footer = files.get('word/footer1.xml').toString('utf8');
  assert.ok(footer.includes('PAGE') && footer.includes('NUMPAGES'));
  assert.ok(footer.includes('WorkDaddy'));
});

test('all 3 templates build valid docx buffers with distinct accent colors', () => {
  const accentByTemplate = {
    'clean-print': '16a34a',
    'matcha-print': '3b6d11',
    academic: '1f2937',
  };
  const seen = new Set();
  for (const tpl of DOCX_TEMPLATES) {
    const files = docxText(buildSessionDocxBuffer(sampleParsed(), { template: tpl.id }));
    const doc = files['word/document.xml'].toString('utf8');
    const styles = files['word/styles.xml'].toString('utf8');
    const accent = accentByTemplate[tpl.id];
    assert.ok(doc.toLowerCase().includes(accent), tpl.id + ' document uses accent ' + accent);
    assert.ok(styles.toLowerCase().includes(accent), tpl.id + ' styles use accent ' + accent);
    assert.ok(!seen.has(accent));
    seen.add(accent);
  }
  const academicDoc = docxText(buildSessionDocxBuffer(sampleParsed(), { template: 'academic' }))['word/document.xml'].toString('utf8');
  assert.ok(academicDoc.includes('Georgia') && academicDoc.includes('SimSun'));
  const matchaFiles = docxText(buildSessionDocxBuffer(sampleParsed(), { template: 'matcha-print' }));
  const matchaDoc = matchaFiles['word/document.xml'].toString('utf8');
  assert.ok(matchaDoc.toLowerCase().includes('f3f7ee'));
  assert.ok(matchaDoc.toLowerCase().includes('2b3a26'));
  const fallbackFiles = docxText(buildSessionDocxBuffer(sampleParsed(), { template: 'nonexistent' }));
  assert.ok(fallbackFiles['word/document.xml'].toString('utf8').toLowerCase().includes('3b6d11'));
  // Every <w:br/> must be wrapped inside <w:r>...</w:r> to satisfy OOXML schema.
  assert.ok(!/<\/w:r><w:br\/>/.test(matchaDoc), 'bare <w:br/> must not appear directly inside <w:p>');
  assert.ok(!/<w:p[^>]*>(?:<w:pPr>.*?<\/w:pPr>)?<w:br\/>/.test(matchaDoc), 'leading bare <w:br/> inside <w:p>');
});

test('secrets are redacted by default and preserved when redact is false', () => {
  const parsed = sampleParsed({
    title: '密钥排查 ' + FAKE_SK,
    turns: [
      {
        index: 1,
        role: 'user',
        timestamp: '2026-08-20T08:00:00.000Z',
        model: 'claude-sonnet-4',
        text: '我的 key 是 ' + FAKE_SK + '，请求头 Authorization: Bearer secret',
        thinking: '检查 Bearer secret 与 ' + FAKE_SK,
        tools: [{ name: 'http', argsPreview: 'token=' + FAKE_SK, status: 'success', outputPreview: 'Bearer secret' }],
        filesChanged: ['/Users/alice/secret.txt'],
        usage: null,
      },
    ],
  });
  const files = docxText(buildSessionDocxBuffer(parsed, {}));
  const doc = files['word/document.xml'].toString('utf8');
  assert.ok(!doc.includes(FAKE_SK), 'sk token must be redacted');
  assert.ok(!doc.includes('Bearer secret'), 'Bearer token must be redacted');
  assert.ok(doc.includes('[REDACTED]'));

  const unredacted = docxText(buildSessionDocxBuffer(parsed, { redact: false }))['word/document.xml'].toString('utf8');
  assert.ok(unredacted.includes(FAKE_SK));

  const masked = docxText(buildSessionDocxBuffer(parsed, { maskPaths: true }))['word/document.xml'].toString('utf8');
  assert.ok(!masked.includes('/Users/alice/'));
  assert.ok(masked.includes('&lt;user&gt;'));
});

test('control characters are stripped and XML metacharacters are escaped safely', () => {
  const dangerousTitle = '标题\x00\x07 <script>&"\' 注入';
  const dangerousText = [
    '正文 <w:t>未闭合 & 符号 "' + '\x00' + '" 与 \x07 响铃',
    '',
    '```html',
    '<img src=x onerror="alert(\'x\')">&',
    '```',
    '',
    '| A & B | <tag> |',
    '| --- | --- |',
    '| "quoted" | \x07 \x00 |',
  ].join('\n');
  const parsed = sampleParsed({
    title: dangerousTitle,
    turns: [
      {
        index: 1,
        role: 'assistant',
        timestamp: '2026-08-20T08:00:00.000Z',
        model: 'm<&>',
        text: dangerousText,
        thinking: 'think \x00 <tag> & "q"',
        tools: [{ name: 'tool<&>', argsPreview: '{"a":"<>&\'"}', status: 'pending', outputPreview: '\x00\x07' }],
        filesChanged: ['a<&>.js'],
        usage: null,
      },
    ],
  });
  const files = docxText(buildSessionDocxBuffer(parsed, {}));
  const doc = files['word/document.xml'].toString('utf8');
  assert.ok(!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(doc), 'no illegal XML control chars');
  assert.ok(!doc.includes('<script>') && !doc.includes('<img '));
  assert.ok(!doc.includes('<w:t>未闭合'));
  assert.ok(doc.includes('&lt;script&gt;'));
  assert.ok(doc.includes('&amp;'));
  assert.ok(doc.includes('&quot;'));
  assert.ok(doc.includes('&apos;'));
});

test('empty turns and missing stats do not throw', () => {
  const variants = [
    {},
    { title: '空会话', turns: [] },
    { title: '无统计', turns: [{ role: 'user', text: '' }, null, { role: 'assistant' }] },
    { title: '缺字段', stats: null, turns: [{ index: 1, role: 'user', text: 'hi', tools: null, filesChanged: null }] },
  ];
  for (const parsed of variants) {
    const files = docxText(buildSessionDocxBuffer(parsed, {}));
    const doc = files['word/document.xml'].toString('utf8');
    assert.ok(doc.includes('w:body'));
  }
  const noOptions = docxText(buildSessionDocxBuffer(undefined, undefined));
  assert.ok(noOptions['word/document.xml'].toString('utf8').includes('未命名会话'));
  const emptyTurnsDoc = docxText(buildSessionDocxBuffer({ title: '空会话', turns: [] }, {}))['word/document.xml'].toString('utf8');
  assert.ok(emptyTurnsDoc.includes('暂无会话内容'));
});

test('markdown content renders headings, code boxes, quotes, lists, tables and inline runs', () => {
  const files = docxText(buildSessionDocxBuffer(sampleParsed(), {}));
  const doc = files['word/document.xml'].toString('utf8');
  assert.ok(doc.includes('<w:pStyle w:val="Heading1"/>'));
  assert.ok(doc.includes('<w:b/>'), 'bold run rendered');
  assert.ok(doc.includes('Consolas'), 'monospace font for code/inline code');
  assert.ok(doc.includes('xml:space="preserve"'));
  assert.ok(doc.includes('<w:pBdr>') && doc.includes('<w:left '), 'left bordered accent bars');
  assert.ok(doc.includes('• '), 'bullet list marker');
  assert.ok(doc.includes('1. '), 'ordered list marker');
  assert.ok(doc.includes('<w:tbl>') && doc.includes('<w:gridCol'), 'real word table rendered');
  assert.ok(doc.includes('<w:tblHeader/>'), 'table header row flagged');
  assert.ok(doc.includes('方案') && doc.includes('事务批插入'));
  assert.ok(doc.includes('思考过程') && doc.includes('工具调用'));
  assert.ok(doc.includes('run_shell') && doc.includes('成功') && doc.includes('失败'));
  assert.ok(doc.includes('文件变更'));
  assert.ok(doc.includes('src/db.js'));
});

test('includeThinking, includeTools and brandPromo toggles behave correctly', () => {
  const minimal = docxText(buildSessionDocxBuffer(sampleParsed(), {
    includeThinking: false,
    includeTools: false,
    brandPromo: false,
  }));
  const doc = minimal['word/document.xml'].toString('utf8');
  assert.ok(!doc.includes('思考过程'));
  assert.ok(!doc.includes('工具调用 / Tools'));
  assert.ok(!doc.includes('run_shell'));
  const footer = minimal['word/footer1.xml'].toString('utf8');
  assert.ok(!footer.includes('WorkDaddy'));
  assert.ok(footer.includes('PAGE') && footer.includes('NUMPAGES'));
  const withBrand = docxText(buildSessionDocxBuffer(sampleParsed(), {}))['word/footer1.xml'].toString('utf8');
  assert.ok(withBrand.includes('WorkDaddy'));
  assert.ok(withBrand.includes('零遥测'));
});
