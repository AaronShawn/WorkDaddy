'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const {
  tokenTotal,
  hitRate,
  parseSubagentInfo,
  extractCallFromLine,
  normalizeTimestamp,
} = require('../scripts/usage-normalize.js');
const { createUsageIndex } = require('../scripts/usage-index.js');

function waitForWorkerIdle(index, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const st = index.getStatus();
      if (st.state === 'ready' || st.state === 'error') return resolve(st);
      if (Date.now() - start > timeoutMs) return reject(new Error('worker timeout: ' + JSON.stringify(st)));
      setTimeout(tick, 40);
    };
    tick();
  });
}

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-usage-idx-'));
  const dataRoot = path.join(dir, 'workbuddy');
  const projectsDir = path.join(dataRoot, 'projects', 'proj-a');
  const dataDir = path.join(dir, 'workdaddy');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataRoot, 'workbuddy.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT, title TEXT, custom_title TEXT, context_window INTEGER, deleted_at TEXT);
    CREATE TABLE session_usage (session_id TEXT PRIMARY KEY, used INTEGER, size INTEGER, updated_at INTEGER, credit_json TEXT);
  `);
  db.close();
  return { dir, dataRoot, projectsDir, dataDir, dbPath };
}

test('usage-normalize keeps input incl. cache_read without double counting', () => {
  assert.equal(tokenTotal(1000, 200, 0), 1200);
  assert.equal(hitRate(800, 1000), 80);
  assert.equal(hitRate(1200, 1000), 100);
  assert.equal(hitRate(0, 0), 0);
  assert.equal(normalizeTimestamp(1790000000), 1790000000000);
  assert.equal(normalizeTimestamp('2026-08-10T12:00:00Z'), Date.parse('2026-08-10T12:00:00Z'));
  assert.deepEqual(parseSubagentInfo('proj/sess-1/subagents/child-9.jsonl'), { isSubagent: true, parentSessionId: 'sess-1' });
  assert.deepEqual(parseSubagentInfo('proj/sess-1.jsonl'), { isSubagent: false, parentSessionId: '' });

  const line = JSON.stringify({
    timestamp: Date.parse('2026-08-10T12:00:00Z'),
    model: 'test-model',
    message: { usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 750 } } },
  });
  const call = extractCallFromLine(line, { sessionId: 's1', isSubagent: false, parentSessionId: '' });
  assert.equal(call.status, 'call');
  assert.equal(call.input, 1000);
  assert.equal(call.cacheRead, 750);
  assert.equal(call.output, 100);
  assert.equal(call.model, 'test-model');
  assert.equal(call.cacheOverInput, 0);

  // Child detail object with only cached_tokens must NOT be misidentified as a call.
  const fakeLine = JSON.stringify({
    timestamp: Date.parse('2026-08-10T12:00:00Z'),
    extra: { prompt_tokens_details: { cached_tokens: 999 } },
  });
  assert.equal(extractCallFromLine(fakeLine, { sessionId: 's1' }).status, 'skip');
});

test('usage-index indexes >90d history, deduplicates cross-account copies, handles append, subagents, deletion, and context', async () => {
  const env = makeTempEnv();
  try {
    const db = new DatabaseSync(env.dbPath);
    db.prepare('INSERT INTO sessions(id, user_id, title, custom_title, context_window, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)').run('sess-1', 'acct-a', 'Main 1', '', 1000000);
    db.prepare('INSERT INTO sessions(id, user_id, title, custom_title, context_window, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)').run('sess-2', 'acct-b', 'Copy 2', '', 300000);
    db.prepare('INSERT INTO session_usage VALUES (?, ?, ?, ?, ?)').run('sess-1', 482589, 1000000, 1798619593494, '{}');
    db.close();

    // 150 days ago (well beyond the old 90-day cutoff!)
    const oldTs = Date.now() - 150 * 86400000;
    const todayTs = Date.now();

    const lineOld = JSON.stringify({
      timestamp: oldTs,
      model: 'claude-test',
      message: { usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 800 } },
    });
    const lineToday = JSON.stringify({
      timestamp: todayTs,
      model: 'deepseek-test',
      message: { usage: { input_tokens: 2000, output_tokens: 300, cache_read_input_tokens: 1500 } },
    });
    const lineSub = JSON.stringify({
      timestamp: todayTs,
      model: 'sub-model',
      message: { usage: { input_tokens: 500, output_tokens: 50, cache_read_input_tokens: 200 } },
    });

    const f1 = path.join(env.projectsDir, 'sess-1.jsonl');
    const f2 = path.join(env.projectsDir, 'sess-2.jsonl'); // synced copy of sess-1!
    const subDir = path.join(env.projectsDir, 'sess-1', 'subagents');
    fs.mkdirSync(subDir, { recursive: true });
    const fSub = path.join(subDir, 'child-1.jsonl');

    fs.writeFileSync(f1, lineOld + '\n' + lineToday + '\n', 'utf8');
    fs.writeFileSync(f2, lineOld + '\n', 'utf8'); // duplicate across accounts!
    fs.writeFileSync(fSub, lineSub + '\n', 'utf8');

    const index = createUsageIndex({
      dataRoot: env.dataRoot,
      dbPath: env.dbPath,
      dataDir: env.dataDir,
    });
    try {

    // Context read-only query
    const ctx = index.getContext('sess-1');
    assert.equal(ctx.available, true);
    assert.equal(ctx.used, 482589);
    assert.equal(ctx.size, 1000000);
    assert.equal(ctx.pct, 48.3);

    // Initial full build
    index.startSync({ bypassThrottle: true });
    const st1 = await waitForWorkerIdle(index);
    assert.equal(st1.state, 'ready');
    assert.equal(st1.uniqueCalls, 3, 'duplicate copy must not double-count');
    assert.equal(st1.duplicateRefs, 1);

    const sumAll = index.getSummary({ includeSubagents: true });
    assert.equal(sumAll.allTime.total, (1000 + 100) + (2000 + 300) + (500 + 50));
    assert.equal(sumAll.allTime.cacheRead, 800 + 1500 + 200);
    assert.equal(sumAll.allTime.uncachedInput, (1000 - 800) + (2000 - 1500) + (500 - 200));

    const sumNoSub = index.getSummary({ includeSubagents: false });
    assert.equal(sumNoSub.allTime.total, (1000 + 100) + (2000 + 300));
    assert.equal(sumNoSub.allTime.calls, 2);

    // Incremental append WITH a partial trailing line (must defer partial line)
    const lineAppended = JSON.stringify({
      timestamp: todayTs,
      model: 'deepseek-test',
      message: { usage: { input_tokens: 400, output_tokens: 100, cache_read_input_tokens: 100 } },
    });
    fs.appendFileSync(f1, lineAppended + '\n{"partial":', 'utf8');
    const r2 = index.startSync({ bypassThrottle: true });
    assert.equal(r2.started, true);
    const st2 = await waitForWorkerIdle(index);
    assert.equal(st2.uniqueCalls, 4);
    assert.equal(index.getSummary({ includeSubagents: true }).allTime.total, 3950 + 500);

    // Deleting synced copy f2 must keep lineOld because f1 still references it
    fs.unlinkSync(f2);
    const r3 = index.startSync({ bypassThrottle: true });
    assert.equal(r3.started, true);
    const st3 = await waitForWorkerIdle(index);
    assert.equal(st3.uniqueCalls, 4);
    assert.equal(st3.duplicateRefs, 0);
    assert.equal(index.getSummary({ includeSubagents: true }).allTime.total, 4450);

    // Deleting fSub must decrement subagent contribution (upstream policy)
    fs.unlinkSync(fSub);
    const r4 = index.startSync({ bypassThrottle: true });
    assert.equal(r4.started, true);
    const st4 = await waitForWorkerIdle(index);
    assert.equal(st4.uniqueCalls, 3);
    assert.equal(index.getSummary({ includeSubagents: true }).allTime.total, 3900);
    } finally {
      index.shutdown();
    }
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(env.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch (_) {}
  }
});

test('usage-index: alias normalization and survivor re-attribution on copy delete', async () => {
  const env = makeTempEnv();
  try {
    const todayTs = Date.now();
    const fA = path.join(env.projectsDir, 'ws1', 'sessA.jsonl');
    const fB = path.join(env.projectsDir, 'ws1', 'sessB.jsonl');
    fs.mkdirSync(path.dirname(fA), { recursive: true });
    const sharedLine = JSON.stringify({
      timestamp: todayTs,
      model: 'deepseek-alias',
      message: { usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 400 } },
    }) + '\n';
    fs.writeFileSync(fA, sharedLine, 'utf8');
    fs.writeFileSync(fB, sharedLine, 'utf8');
    // Make B newer so it is processed first and initially owns the deduplicated call.
    const futureSec = (Date.now() + 5000) / 1000;
    fs.utimesSync(fB, futureSec, futureSec);

    const db = new DatabaseSync(env.dbPath);
    const ins = db.prepare('INSERT INTO sessions(id, user_id, context_window, deleted_at) VALUES (?, ?, ?, NULL)');
    ins.run('sessA', 'raw-uid-a', 1000000);
    ins.run('sessB', 'uid-b', 1000000);
    db.close();

    const index = createUsageIndex({
      dataRoot: env.dataRoot,
      dbPath: env.dbPath,
      dataDir: env.dataDir,
      getAccountAliases: () => ({ 'raw-uid-a': 'uid-a' }),
    });
    try {
      index.startSync({ bypassThrottle: true });
      await waitForWorkerIdle(index);
      assert.equal(index.getSummary({ account: 'uid-b' }).allTime.total, 1200);
      assert.equal(index.getSummary({ account: 'uid-a' }).allTime.total, 0);

      // Delete B's newer copy; ownership must transfer back to canonical uid-a.
      fs.unlinkSync(fB);
      index.startSync({ bypassThrottle: true });
      await waitForWorkerIdle(index);
      assert.equal(index.getSummary({ account: 'uid-b' }).allTime.total, 0);
      assert.equal(index.getSummary({ account: 'uid-a' }).allTime.total, 1200);
      assert.equal(index.getSummary({ account: 'raw-uid-a' }).allTime.total, 0);
    } finally {
      index.shutdown();
    }
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(env.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch (_) {}
  }
});

test('usage-index skips worker launch when inputs are unchanged', async () => {
  const env = makeTempEnv();
  try {
    const line = JSON.stringify({
      timestamp: Date.now(),
      model: 'skip-test',
      message: { usage: { input_tokens: 100, output_tokens: 20 } },
    });
    const f = path.join(env.projectsDir, 'sess-skip.jsonl');
    fs.writeFileSync(f, line + '\n', 'utf8');
    const index = createUsageIndex({ dataRoot: env.dataRoot, dbPath: env.dbPath, dataDir: env.dataDir });
    try {
      assert.equal(index.startSync({ bypassThrottle: true }).started, true);
      const first = await waitForWorkerIdle(index);
      assert.equal(first.state, 'ready');
      assert.equal(first.uniqueCalls, 1);

      const skipped = index.startSync({ bypassThrottle: true });
      assert.equal(skipped.started, false);
      assert.equal(skipped.unchanged, true);
      assert.equal(index.getStatus().state, 'ready');

      const line2 = JSON.stringify({
        timestamp: Date.now() + 1000,
        model: 'skip-test',
        message: { usage: { input_tokens: 250, output_tokens: 30 } },
      });
      fs.appendFileSync(f, line2 + '\n', 'utf8');
      assert.equal(index.startSync({ bypassThrottle: true }).started, true);
      const second = await waitForWorkerIdle(index);
      assert.equal(second.uniqueCalls, 2);
    } finally {
      index.shutdown();
    }
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(env.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch (_) {}
  }
});

test('usage-index caches session owners and refreshes them when workbuddy.db changes', async () => {
  const env = makeTempEnv();
  try {
    const line = JSON.stringify({
      timestamp: Date.now(),
      model: 'owner-test',
      message: { usage: { input_tokens: 300, output_tokens: 40 } },
    });
    fs.writeFileSync(path.join(env.projectsDir, 'sess-owner.jsonl'), line + '\n', 'utf8');
    const index = createUsageIndex({ dataRoot: env.dataRoot, dbPath: env.dbPath, dataDir: env.dataDir });
    try {
      index.startSync({ bypassThrottle: true });
      await waitForWorkerIdle(index);
      assert.equal(index.getSummary({ includeSubagents: true }).allTime.total, 340);
      assert.equal(index.getSummary({ account: 'uid-owner' }).allTime.total, 0);

      const db = new DatabaseSync(env.dbPath);
      db.prepare('INSERT INTO sessions(id, user_id, context_window, deleted_at) VALUES (?, ?, ?, NULL)').run('sess-owner', 'uid-owner', 1000000);
      db.close();
      assert.equal(index.startSync({ bypassThrottle: true }).started, true);
      await waitForWorkerIdle(index);
      assert.equal(index.getSummary({ account: 'uid-owner' }).allTime.total, 340);
    } finally {
      index.shutdown();
    }
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(env.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch (_) {}
  }
});

test('usage-index streams lines that span read chunks without losing data', async () => {
  const env = makeTempEnv();
  try {
    const bigPad = 'x'.repeat(1100 * 1024);
    const line1 = JSON.stringify({
      timestamp: Date.now() - 1000,
      model: 'chunk-test',
      message: { usage: { input_tokens: 1200, output_tokens: 80 } },
      pad: bigPad,
    });
    const line2 = JSON.stringify({
      timestamp: Date.now(),
      model: 'chunk-test',
      message: { usage: { input_tokens: 400, output_tokens: 20 } },
    });
    fs.writeFileSync(path.join(env.projectsDir, 'sess-chunk.jsonl'), line1 + '\n' + line2 + '\n', 'utf8');
    const index = createUsageIndex({ dataRoot: env.dataRoot, dbPath: env.dbPath, dataDir: env.dataDir });
    try {
      index.startSync({ bypassThrottle: true });
      const st = await waitForWorkerIdle(index);
      assert.equal(st.state, 'ready');
      assert.equal(st.uniqueCalls, 2);
      assert.equal(index.getSummary({ includeSubagents: true }).allTime.total, 1700);
    } finally {
      index.shutdown();
    }
  } finally {
    await new Promise((r) => setTimeout(r, 80));
    try { fs.rmSync(env.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch (_) {}
  }
});

test('getDayBreakdown and getContext dual cache metrics reflect indexed rows with read-only connection reuse', async () => {
  const env = makeTempEnv();
  const { localDayString } = require('../scripts/usage-normalize.js');
  try {
    const db = new DatabaseSync(env.dbPath);
    db.prepare('INSERT INTO sessions(id, user_id, title, custom_title, context_window, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)').run('sess-dc', 'acct-a', 'Dual', '', 200000);
    db.prepare('INSERT INTO session_usage VALUES (?, ?, ?, ?, ?)').run('sess-dc', 50000, 200000, Date.now(), '{}');
    db.close();

    const base = Date.now() - 3600000;
    const mk = (ts, model, input, cr, out) => JSON.stringify({ timestamp: ts, model, message: { usage: { input_tokens: input, output_tokens: out, cache_read_input_tokens: cr } } });
    fs.writeFileSync(path.join(env.projectsDir, 'sess-dc.jsonl'), mk(base, 'model-old', 1000, 600, 100) + '\n' + mk(base + 60000, 'model-new', 2000, 1000, 200) + '\n');
    const subDir = path.join(env.projectsDir, 'sess-dc', 'subagents');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(subDir, 'child-9.jsonl'), mk(base + 120000, 'sub-model', 500, 250, 50) + '\n');

    const index = createUsageIndex({ dataRoot: env.dataRoot, dbPath: env.dbPath, dataDir: env.dataDir });
    try {
      index.startSync({ bypassThrottle: true });
      const st = await waitForWorkerIdle(index);
      assert.equal(st.state, 'ready');

      const day = localDayString(base);
      const dd = index.getDayBreakdown({ day, includeSubagents: false });
      assert.equal(dd.models.length >= 1, true);
      const newRow = dd.models.find(m => m.model === 'model-new');
      assert.ok(newRow, 'day breakdown includes model-new');
      assert.equal(newRow.input, 2000);
      assert.equal(dd.totals.input, 3000, 'model-old + model-new input without subagent');

      const ctx = index.getContext('sess-dc');
      assert.equal(ctx.available, true);
      assert.equal(ctx.used, 50000);
      assert.ok(ctx.sessionCache, 'sessionCache populated');
      assert.ok(ctx.sessionCache.calls >= 2);
      assert.ok(ctx.lastTurnCache && ctx.lastTurnCache.model === 'model-new', 'lastTurnCache tracks latest main-session model, got ' + JSON.stringify(ctx.lastTurnCache));
      // Context cache returns cached object on immediate second call (no error, consistent shape)
      const ctx2 = index.getContext('sess-dc');
      assert.equal(ctx2.used, 50000);
    } finally {
      index.shutdown();
    }
  } finally {
    fs.rmSync(env.dir, { recursive: true, force: true });
  }
});
