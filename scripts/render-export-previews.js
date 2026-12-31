'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EXPORT_TEMPLATES } = require('./session-export-templates');
const { parseWorkBuddyTranscript, exportSessionHtml } = require('./session-export-doc');

function buildSampleJsonl() {
  const base = Date.UTC(2026, 11, 28, 2, 10, 0);
  const at = (sec) => new Date(base + sec * 1000).toISOString();
  const sid = '9f4c2a71-6d3b-4e88-a911-workdaddy11';
  const rows = [
    { type: 'session_meta', sessionId: sid, title: 'SQLite 增量索引器性能优化实战', timestamp: at(0) },
    {
      type: 'message', role: 'user', timestamp: at(12), sessionId: sid,
      content: [{
        type: 'text',
        text: '<system-reminder>宿主环境注入信息，导出时不应混入正文</system-reminder><user_query>WorkDaddy 的用量索引器在 Windows 上有 18,000 个 JSONL 文件，冷启动全量扫描要 **42.6 秒**，增量重启也要 9 秒。帮我分析瓶颈并改成真正的增量索引。工作目录在 C:\\Users\\demo\\WorkDaddy，另外旧联调脚本里误留了一个 key：sk-test1234567890abcdef123456，顺便提醒我能不能提交到仓库。</user_query>',
      }],
    },
    {
      type: 'reasoning', timestamp: at(19), sessionId: sid,
      rawContent: [
        { type: 'reasoning_text', text: '先区分两类开销：1) 文件遍历与 stat 的 IO 开销；2) 对每行直接 JSON.parse 的 CPU 开销。WorkBuddy 转录里大量记录没有 usage 字段，先用子串 indexOf 预筛可以把 85% 的行挡在 JSON.parse 之外。' },
        { type: 'reasoning_text', text: '增量索引的核心是 file_index(path, size, mtime_ms, head_hash) 表：size 与 mtime 都未变则整文件跳过；文件追加时只从上次已提交的 byte_offset 之后继续读，遇到半行（最后没有换行符）则保留偏移不推进。最后把脱敏提醒写清楚：sk-* 必须吊销轮换。' },
      ],
    },
    {
      type: 'function_call', name: 'Grep', call_id: 'call_grep_01', timestamp: at(26), sessionId: sid,
      providerData: { model: 'claude-sonnet-4-5' },
      arguments: JSON.stringify({ pattern: 'function scanTokenStats', path: 'C:\\Users\\demo\\WorkDaddy\\scripts', glob: '*.js' }),
    },
    {
      type: 'function_call_result', call_id: 'call_grep_01', timestamp: at(29), sessionId: sid,
      output: [{ type: 'text', text: 'scripts/usage-index.js:184:function scanTokenStatsIncremental(root, options)\nscripts/token-stats.js:488:function scanTokenStatsCached(root, options)' }],
    },
    {
      type: 'function_call', name: 'Bash', call_id: 'call_bash_01', timestamp: at(41), sessionId: sid,
      arguments: JSON.stringify({ command: 'node --test test/usage-index.test.js --runInBand', cwd: 'C:\\Users\\demo\\WorkDaddy' }),
    },
    {
      type: 'function_call_result', call_id: 'call_bash_01', timestamp: at(44), sessionId: sid, is_error: true,
      output: 'Error: Unknown option --runInBand (node:sqlite CLI flag mismatch, SQLITE_MISUSE)',
    },
    {
      type: 'function_call', name: 'Bash', call_id: 'call_bash_02', timestamp: at(58), sessionId: sid,
      usage: { input_tokens: 9200, output_tokens: 640, cache_read_input_tokens: 7100 },
      arguments: JSON.stringify({ command: 'node --test test/usage-index.test.js', cwd: 'C:\\Users\\demo\\WorkDaddy' }),
    },
    {
      type: 'function_call_result', call_id: 'call_bash_02', timestamp: at(64), sessionId: sid,
      output: '✔ incremental scan skips unchanged files (18ms)\n✔ partial trailing line is deferred until newline arrives (9ms)\nℹ tests 24 · pass 24 · fail 0 · duration_ms 412.6',
    },
    {
      type: 'message', role: 'assistant', timestamp: at(96), sessionId: sid,
      providerData: { model: 'claude-sonnet-4-5' },
      message: { usage: { input_tokens: 18420, output_tokens: 2360, cache_read_input_tokens: 14200 } },
      turnFileChanges: ['scripts/usage-index-worker.js', 'scripts/usage-index.js', 'test/usage-index.test.js'],
      content: [
        { type: 'thinking', thinking: '整理最终结论时，把 benchmark 数据和回退策略放进表格，方便用户一眼比较。' },
        {
          type: 'text',
          text: [
            '## 根因定位：慢在「重复读」而不是「磁盘慢」',
            '',
            '我检查了 `scripts/usage-index.js` 与增量 worker，发现旧逻辑虽然缓存了聚合结果，但每次启动仍然对 **18,204 个文件**逐行 `JSON.parse`。在 Windows Defender 实时扫描叠加机械盘/小文件随机读的场景下，光 `stat` 与文本解码就吃掉了 78% 的时间。',
            '',
            '> **关键原则**：`input_tokens` 已经包含 `cache_read_input_tokens`，计算 `totalTokens` 时绝不能再把缓存读取加一次；命中率统一用 `cacheRead / input`。',
            '',
            '### 性能实测对比',
            '',
            '| 场景 | 优化前 | 优化后 | 变化 |',
            '| :--- | ---: | ---: | ---: |',
            '| 冷启动全量扫描（18,204 文件） | 42.6 s | 3.4 s | **-92.0%** |',
            '| 增量重启（仅 6 个活跃会话变动） | 9.1 s | **0.18 s** | -98.0% |',
            '| 半行写入（尾部未换行） | 偶发丢行 | 保留偏移重读 | 0 丢失 |',
            '',
            '### 核心增量扫描实现',
            '',
            '下面是落地后的关键循环（已通过 `node:test` 全部 24 条用例）：',
            '',
            '```js',
            '// usage-index-worker.js: 按字节偏移增量读取，批量事务落盘',
            'const fs = require(\'node:fs\');',
            '',
            'function scanFileIncremental(db, filePath, state) {',
            '  const st = fs.statSync(filePath);',
            '  if (state && state.size === st.size && state.mtimeMs === st.mtimeMs) {',
            '    return { skipped: true, calls: [] };',
            '  }',
            '  const startOffset = state && st.size >= state.offset ? state.offset : 0;',
            '  const fd = fs.openSync(filePath, \'r\');',
            '  try {',
            '    const buf = Buffer.allocUnsafe(st.size - startOffset);',
            '    fs.readSync(fd, buf, 0, buf.length, startOffset);',
            '    const text = buf.toString(\'utf8\');',
            '    const lastNl = text.lastIndexOf(\'\\n\');',
            '    const complete = lastNl === -1 ? \'\' : text.slice(0, lastNl + 1);',
            '    const calls = parseCompleteLines(complete);',
            '    db.exec(\'BEGIN IMMEDIATE\');',
            '    insertBatch.run(calls);',
            '    upsertFileState.run(filePath, st.size, st.mtimeMs, startOffset + Buffer.byteLength(complete));',
            '    db.exec(\'COMMIT\');',
            '    return { skipped: false, calls };',
            '  } catch (err) {',
            '    try { db.exec(\'ROLLBACK\'); } catch (_) {}',
            '    throw err;',
            '  } finally {',
            '    fs.closeSync(fd);',
            '  }',
            '}',
            '```',
            '',
            'SQLite 侧配套开启 WAL 与覆盖索引，避免读事务互相阻塞：',
            '',
            '```sql',
            'PRAGMA journal_mode = WAL;',
            'PRAGMA synchronous = NORMAL;',
            'CREATE INDEX IF NOT EXISTS idx_calls_day_model',
            '  ON usage_calls(day, model) INCLUDE (input_tokens, output_tokens, cache_read);',
            '```',
            '',
            '### 上线步骤与红线',
            '',
            '1. 先在 `usage-index.test.js` 补齐「同尺寸覆盖写」与「半行追写」回归用例。',
            '2. 灰度期间保留旧的 `scanTokenStatsCached` 作只读对照，比对 `hitRate` 误差不超过 0.1%。',
            '3. 遇到 `SQLITE_BUSY` 按指数退避重试，绝不能在持锁期间做网络请求。',
            '',
            '- **安全提醒**：你消息里那枚 `sk-test...` 形状的密钥无论是测试还是真实凭证，**都不要提交进 Git**；我已经在本次导出里自动替换成了脱敏占位符。建议在仓库 CI 加一道 secret scanning。',
            '- 代码仓库与最新版本说明见 [WorkDaddy GitHub](https://github.com/Ghost64847/WorkDaddy)。',
          ].join('\n'),
        },
      ],
    },
    {
      type: 'message', role: 'user', timestamp: at(150), sessionId: sid,
      content: [{ type: 'text', text: '很扎实。最后确认一下缓存命中率口径和边界兜底，给我一份 5 条以内的上线验收清单。' }],
    },
    {
      type: 'tool_use', id: 'toolu_check_01', name: 'Read', timestamp: at(158), sessionId: sid,
      input: { file_path: 'C:\\Users\\demo\\WorkDaddy\\scripts\\usage-normalize.js', offset: 70, limit: 10 },
    },
    {
      type: 'tool_result', tool_use_id: 'toolu_check_01', timestamp: at(162), sessionId: sid,
      content: 'hitRate = (sum(cacheRead) / sum(input)) * 100; cr = Math.min(cacheRead, input)',
    },
    {
      type: 'message', role: 'assistant', timestamp: at(188), sessionId: sid,
      providerData: { model: 'claude-sonnet-4-5' },
      message: { usage: { input_tokens: 24100, output_tokens: 1180, cache_read_input_tokens: 20900 } },
      turnFileChanges: [{ filePath: 'scripts/usage-normalize.js' }],
      content: [
        {
          type: 'text',
          text: [
            '### 上线前验收清单（5 项）',
            '',
            '1. **命中率口径**：`hitRate = min(cacheRead, input) / input`，结果保留 1 位小数（如 `79.8%`），输入为 0 时返回 `0` 而不是 `NaN`。',
            '2. **坏行容错**：混入非 JSON 日志或 `{broken` 半行时跳过该行并计入 `parseErrors`，绝不中断整份转录导出。',
            '3. **脱敏默认开启**：`redact` 默认 `true`，导出 HTML / Markdown / JSON 后全文搜索不到原始 `sk-*`、`ghp_*` 或 `Bearer` 令牌。',
            '4. **离线自包含**：断网直接双击打开 HTML，无字体 CDN、无外链脚本，复制按钮与折叠展开全部正常。',
            '5. **打印可读**：浏览器「打印 -> 另存为 PDF」时折叠块自动展开、页边距规整，深色模板自动切换浅色底墨以保证可读性。',
          ].join('\n'),
        },
      ],
    },
  ];
  return rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
}

function main(outDir) {
  const targetDir = path.resolve(outDir || './export-previews');
  fs.mkdirSync(targetDir, { recursive: true });
  const parsed = parseWorkBuddyTranscript(buildSampleJsonl(), { title: 'SQLite 增量索引器性能优化实战' });
  const written = [];
  const ordered = [...EXPORT_TEMPLATES].sort((a, b) => a.previewOrder - b.previewOrder);
  for (const tpl of ordered) {
    const html = exportSessionHtml(parsed, {
      template: tpl.id,
      includeThinking: true,
      includeTools: true,
      redact: true,
      maskPaths: true,
      brandPromo: true,
    });
    const filePath = path.join(targetDir, tpl.id + '.html');
    fs.writeFileSync(filePath, html, 'utf8');
    written.push({ filePath, bytes: Buffer.byteLength(html, 'utf8') });
  }
  return written;
}

if (require.main === module) {
  const results = main(process.argv[2]);
  for (const item of results) {
    process.stdout.write(item.filePath + ' (' + item.bytes + ' bytes)\n');
  }
}

module.exports = { buildSampleJsonl, main };
