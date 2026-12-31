'use strict';

/**
 * Main-thread coordinator and fast read-only query API for usage-index.sqlite.
 *
 * All heavy JSONL parsing happens inside usage-index-worker.js so daemon HTTP
 * routes always return in milliseconds without blocking the event loop.
 */

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { hitRate, localDayString, tokenTotal, sessionRoot, walkJsonlFiles } = require('./usage-normalize.js');

const MIN_SYNC_INTERVAL_MS = 15000;
const AUTO_SYNC_INTERVAL_MS = 60000;
const CONTEXT_CACHE_MS = 2000;
const CONTEXT_CACHE_MAX = 64;

function emptyBucket() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, uncachedInput: 0, total: 0, calls: 0, hitRate: 0, cacheOverInput: 0 };
}

function finishBucket(raw) {
  const input = Number(raw.input) || 0;
  const output = Number(raw.output) || 0;
  const cacheRead = Number(raw.cache_read != null ? raw.cache_read : raw.cacheRead) || 0;
  const cacheWrite = Number(raw.cache_write != null ? raw.cache_write : raw.cacheWrite) || 0;
  const calls = Number(raw.calls) || 0;
  const cacheOverInput = Number(raw.cache_over_input != null ? raw.cache_over_input : raw.cacheOverInput) || 0;
  const uncachedInput = Math.max(0, input - Math.min(cacheRead, input));
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    uncachedInput,
    total: tokenTotal(input, output, cacheWrite),
    calls,
    hitRate: hitRate(cacheRead, input),
    cacheOverInput,
  };
}

function buildFilterSql({ account = '', model = '', includeSubagents = true, from = '', to = '' } = {}) {
  const clauses = [];
  const params = [];
  if (from) { clauses.push('day >= ?'); params.push(from); }
  if (to) { clauses.push('day <= ?'); params.push(to); }
  if (account === '__unowned__') {
    clauses.push("account = ''");
  } else if (account) {
    clauses.push('account = ?');
    params.push(account);
  }
  if (model) { clauses.push('model = ?'); params.push(model); }
  if (!includeSubagents) { clauses.push('is_subagent = 0'); }
  return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
}

function rangeBounds(range, now = new Date()) {
  const today = localDayString(now.getTime());
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  if (range === 'today') return { from: today, to: today };
  if (range === 'month') return { from: `${y}-${m}-01`, to: today };
  if (range === 'year') return { from: `${y}-01-01`, to: today };
  if (range === '7d' || range === '30d' || range === '90d') {
    const days = Number(range.slice(0, -1));
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
    return { from: localDayString(d.getTime()), to: today };
  }
  return { from: '', to: '' };
}

function createUsageIndex(options = {}) {
  const dataRoot = options.dataRoot || '';
  const dbPath = options.dbPath || '';
  const indexDbPath = options.indexDbPath || path.join(options.dataDir || dataRoot, 'usage-index.sqlite');
  const getAccountAliases = typeof options.getAccountAliases === 'function' ? options.getAccountAliases : () => null;
  const log = typeof options.log === 'function' ? options.log : () => {};
  const workerFile = path.join(__dirname, 'usage-index-worker.js');

  let worker = null;
  let workerResult = null;
  let readDb = null;
  let officialDb = null;
  let officialStmts = null;
  const contextCache = new Map();
  let autoTimer = null;
  let stopped = false;
  let lastTriggerAt = 0;
  let lastSyncedSignature = '';
  let pendingSignature = '';
  let liveState = {
    state: 'idle',
    filesDone: 0,
    filesTotal: 0,
    lastSyncAt: 0,
    lastDurationMs: 0,
    lastError: '',
  };

  function closeReadDb() {
    if (!readDb) return;
    try { readDb.close(); } catch (_) {}
    readDb = null;
  }

  function openReadDb() {
    if (!fs.existsSync(indexDbPath)) return null;
    if (readDb) return readDb;
    try {
      readDb = new DatabaseSync(indexDbPath, { readOnly: true });
      readDb.exec('PRAGMA busy_timeout = 2000;');
      return readDb;
    } catch (_) {
      readDb = null;
      return null;
    }
  }

  function readMetaMap() {
    const db = openReadDb();
    const map = {};
    if (!db) return map;
    try {
      for (const row of db.prepare('SELECT key, value FROM index_meta').all()) {
        map[row.key] = row.value;
      }
    } catch (_) {
      closeReadDb();
    }
    return map;
  }

  function getStatus() {
    const meta = readMetaMap();
    const building = liveState.state === 'building' && !!worker;
    const filesTotal = building ? liveState.filesTotal : (Number(meta.files_total) || 0);
    const filesDone = building ? liveState.filesDone : (Number(meta.files_done) || 0);
    const rawMetaStatus = meta.status === 'building' && !worker ? 'error' : (meta.status || '');
    const state = building ? 'building' : (liveState.state === 'error' ? 'error' : (rawMetaStatus || liveState.state || 'idle'));
    const percent = filesTotal > 0 ? Math.min(100, Math.round((filesDone / filesTotal) * 100)) : (state === 'ready' ? 100 : 0);
    return {
      state,
      complete: state === 'ready',
      filesDone,
      filesTotal,
      percent,
      coverageStart: meta.coverage_start || '',
      coverageEnd: meta.coverage_end || '',
      lastSyncAt: Number(meta.last_sync_at) || liveState.lastSyncAt || 0,
      lastDurationMs: Number(meta.last_duration_ms) || liveState.lastDurationMs || 0,
      uniqueCalls: Number(meta.unique_calls) || 0,
      duplicateRefs: Number(meta.duplicate_refs) || 0,
      parseErrors: Number(meta.parse_errors) || 0,
      error: building ? '' : (meta.last_error || liveState.lastError || ''),
      exists: fs.existsSync(indexDbPath),
    };
  }

  // Cheap main-thread input check so the 60s auto sync does not spawn a worker
  // (and re-open both SQLite databases) when no transcript or owner source changed.
  function computeInputSignature(accountAliases) {
    if (!dataRoot) return '';
    let files = [];
    try { files = walkJsonlFiles(sessionRoot(dataRoot), 50000); } catch (_) { files = []; }
    let totalSize = 0;
    let sum = 0;
    const root = sessionRoot(dataRoot);
    for (const file of files) {
      const rel = path.relative(root, file.path).replace(/\\/g, '/');
      const text = rel + '|' + (Number(file.size) || 0) + '|' + Math.round(Number(file.mtimeMs) || 0);
      let h = 2166136261;
      for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      sum = (sum + (h >>> 0)) >>> 0;
      totalSize += Number(file.size) || 0;
    }
    let dbSig = 'missing';
    try {
      const st = fs.statSync(dbPath);
      dbSig = st.size + ':' + Math.round(st.mtimeMs);
    } catch (_) {}
    let aliasSig = '';
    if (accountAliases && typeof accountAliases === 'object') {
      const keys = Object.keys(accountAliases).sort();
      let h = 2166136261;
      for (const key of keys) {
        const text = key + '=' + accountAliases[key];
        for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      }
      aliasSig = keys.length + ':' + (h >>> 0);
    }
    return files.length + ':' + totalSize + ':' + sum + ':' + dbSig + ':' + aliasSig;
  }

  function startSync({ forceRebuild = false, bypassThrottle = false } = {}) {
    if (stopped || !dataRoot) return { started: false, status: getStatus() };
    if (worker) return { started: false, alreadyRunning: true, status: getStatus() };
    let accountAliases = null;
    try { accountAliases = getAccountAliases() || null; } catch (_) { accountAliases = null; }
    const signature = computeInputSignature(accountAliases);
    if (!forceRebuild && lastSyncedSignature && signature === lastSyncedSignature) {
      return { started: false, unchanged: true, status: getStatus() };
    }
    const now = Date.now();
    if (!forceRebuild && !bypassThrottle && now - lastTriggerAt < MIN_SYNC_INTERVAL_MS) {
      return { started: false, throttled: true, status: getStatus() };
    }
    lastTriggerAt = now;
    workerResult = null;
    pendingSignature = signature;
    liveState = { ...liveState, state: 'building', lastError: '' };
    closeReadDb();

    try {
      worker = new Worker(workerFile, {
        workerData: { dataRoot, dbPath, indexDbPath, accountAliases, forceRebuild },
      });
    } catch (error) {
      liveState = { ...liveState, state: 'error', lastError: String((error && error.message) || error) };
      log('[usage-index] 启动索引 Worker 失败: ' + liveState.lastError);
      return { started: false, error: liveState.lastError, status: getStatus() };
    }

    worker.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'progress') {
        liveState = {
          ...liveState,
          state: 'building',
          filesDone: Number(msg.filesDone) || 0,
          filesTotal: Number(msg.filesTotal) || 0,
        };
      } else if (msg.type === 'done') {
        lastSyncedSignature = pendingSignature;
        workerResult = {
          state: 'ready',
          filesDone: Number(msg.filesDone) || 0,
          filesTotal: Number(msg.filesTotal) || 0,
          lastSyncAt: Date.now(),
          lastDurationMs: Number(msg.durationMs) || 0,
          lastError: '',
        };
        log(`[usage-index] 同步完成: ${msg.filesDone}/${msg.filesTotal} 文件 (全解析=${msg.parsedFiles}, 增量=${msg.appendedFiles}, 跳过=${msg.skippedFiles}, 删除=${msg.deletedFiles}), 唯一调用=${msg.uniqueCalls}, 去重副本=${msg.duplicateRefs}, 耗时=${msg.durationMs}ms`);
      } else if (msg.type === 'error') {
        workerResult = { state: 'error', lastError: String(msg.error || 'worker error') };
        log('[usage-index] 索引失败: ' + workerResult.lastError);
      }
    });

    worker.on('error', (error) => {
      workerResult = { state: 'error', lastError: String((error && error.message) || error) };
      log('[usage-index] Worker 异常: ' + workerResult.lastError);
    });

    worker.on('exit', () => {
      worker = null;
      if (workerResult) {
        liveState = { ...liveState, ...workerResult };
      } else if (liveState.state === 'building') {
        liveState = { ...liveState, state: 'error', lastError: 'worker exited unexpectedly' };
      }
      workerResult = null;
    });

    return { started: true, status: getStatus() };
  }

  function startAutoSync() {
    if (stopped || autoTimer || !dataRoot) return;
    // Slight startup delay so daemon HTTP/CDP connect stays instant.
    const kickoff = setTimeout(() => startSync({ bypassThrottle: true }), 2500);
    if (kickoff.unref) kickoff.unref();
    autoTimer = setInterval(() => {
      if (!stopped && !worker) startSync();
    }, AUTO_SYNC_INTERVAL_MS);
    if (autoTimer.unref) autoTimer.unref();
  }

  function queryBucket(db, filter) {
    const { where, params } = buildFilterSql(filter);
    const row = db.prepare(`
      SELECT
        COALESCE(SUM(input), 0) AS input,
        COALESCE(SUM(output), 0) AS output,
        COALESCE(SUM(cache_read), 0) AS cache_read,
        COALESCE(SUM(cache_write), 0) AS cache_write,
        COALESCE(SUM(calls), 0) AS calls,
        COALESCE(SUM(cache_over_input), 0) AS cache_over_input,
        COUNT(DISTINCT NULLIF(day, '')) AS active_days,
        MIN(NULLIF(day, '')) AS first_day,
        MAX(NULLIF(day, '')) AS last_day
      FROM daily_usage ${where}
    `).get(...params);
    return {
      ...finishBucket(row || {}),
      activeDays: Number(row && row.active_days) || 0,
      firstDay: (row && row.first_day) || '',
      lastDay: (row && row.last_day) || '',
    };
  }

  function getSummary({ account = '', model = '', includeSubagents = true, accounts = [] } = {}) {
    const index = getStatus();
    const db = openReadDb();
    const now = new Date();
    const todayStr = localDayString(now.getTime());
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const yearStart = `${now.getFullYear()}-01-01`;

    if (!db) {
      if (!worker && !stopped) startSync({ bypassThrottle: true });
      const empty = { ...emptyBucket(), activeDays: 0, firstDay: '', lastDay: '' };
      return {
        allTime: empty,
        today: empty,
        month: empty,
        year: empty,
        subagents: { main: emptyBucket(), subagent: emptyBucket() },
        accounts: [],
        scope: { account, model, includeSubagents },
        index: getStatus(),
      };
    }

    try {
      const base = { account, model, includeSubagents };
      const allTime = queryBucket(db, base);
      const today = queryBucket(db, { ...base, from: todayStr, to: todayStr });
      const month = queryBucket(db, { ...base, from: monthStart, to: todayStr });
      const year = queryBucket(db, { ...base, from: yearStart, to: todayStr });

      const subWhere = buildFilterSql({ account, model, includeSubagents: true });
      const subRows = db.prepare(`
        SELECT is_subagent,
          COALESCE(SUM(input), 0) AS input,
          COALESCE(SUM(output), 0) AS output,
          COALESCE(SUM(cache_read), 0) AS cache_read,
          COALESCE(SUM(cache_write), 0) AS cache_write,
          COALESCE(SUM(calls), 0) AS calls,
          COALESCE(SUM(cache_over_input), 0) AS cache_over_input
        FROM daily_usage ${subWhere.where}
        GROUP BY is_subagent
      `).all(...subWhere.params);
      const mainRaw = subRows.find((r) => !r.is_subagent) || {};
      const subRaw = subRows.find((r) => r.is_subagent) || {};

      const accFilter = buildFilterSql({ model, includeSubagents });
      const accRows = db.prepare(`
        SELECT account,
          COALESCE(SUM(input), 0) AS input,
          COALESCE(SUM(output), 0) AS output,
          COALESCE(SUM(cache_read), 0) AS cache_read,
          COALESCE(SUM(cache_write), 0) AS cache_write,
          COALESCE(SUM(calls), 0) AS calls
        FROM daily_usage ${accFilter.where}
        GROUP BY account
      `).all(...accFilter.params);

      const nameMap = new Map();
      for (const a of accounts || []) {
        if (a && a.uid) nameMap.set(String(a.uid), a.nickname || a.uid);
      }
      const accountList = accRows
        .map((r) => ({
          account: r.account || '__unowned__',
          nickname: r.account ? (nameMap.get(r.account) || r.account) : '未归属',
          ...finishBucket(r),
        }))
        .sort((a, b) => b.total - a.total);

      return {
        allTime,
        today,
        month,
        year,
        subagents: { main: finishBucket(mainRaw), subagent: finishBucket(subRaw) },
        accounts: accountList,
        scope: { account, model, includeSubagents },
        index,
      };
    } catch (error) {
      closeReadDb();
      return {
        allTime: { ...emptyBucket(), activeDays: 0, firstDay: '', lastDay: '' },
        today: { ...emptyBucket(), activeDays: 0, firstDay: '', lastDay: '' },
        month: { ...emptyBucket(), activeDays: 0, firstDay: '', lastDay: '' },
        year: { ...emptyBucket(), activeDays: 0, firstDay: '', lastDay: '' },
        subagents: { main: emptyBucket(), subagent: emptyBucket() },
        accounts: [],
        scope: { account, model, includeSubagents },
        index: { ...index, error: String((error && error.message) || error) },
      };
    }
  }

  function getActivity({ from = '', to = '', account = '', model = '', includeSubagents = true } = {}) {
    const db = openReadDb();
    if (!db) return { days: [], firstDay: '', lastDay: '', activeDays: 0, totals: emptyBucket(), index: getStatus() };
    try {
      const { where, params } = buildFilterSql({ from, to, account, model, includeSubagents });
      const rows = db.prepare(`
        SELECT day,
          COALESCE(SUM(input), 0) AS input,
          COALESCE(SUM(output), 0) AS output,
          COALESCE(SUM(cache_read), 0) AS cache_read,
          COALESCE(SUM(cache_write), 0) AS cache_write,
          COALESCE(SUM(calls), 0) AS calls,
          COALESCE(SUM(cache_over_input), 0) AS cache_over_input
        FROM daily_usage
        ${where ? where + " AND day != ''" : "WHERE day != ''"}
        GROUP BY day
        ORDER BY day ASC
      `).all(...params);
      const totalsRaw = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cacheOverInput: 0 };
      const days = rows.map((r) => {
        const b = finishBucket(r);
        totalsRaw.input += b.input;
        totalsRaw.output += b.output;
        totalsRaw.cacheRead += b.cacheRead;
        totalsRaw.cacheWrite += b.cacheWrite;
        totalsRaw.calls += b.calls;
        totalsRaw.cacheOverInput += b.cacheOverInput;
        return { day: r.day, ...b };
      });
      return {
        days,
        firstDay: days.length ? days[0].day : '',
        lastDay: days.length ? days[days.length - 1].day : '',
        activeDays: days.length,
        totals: finishBucket(totalsRaw),
        scope: { from, to, account, model, includeSubagents },
        index: getStatus(),
      };
    } catch (_) {
      closeReadDb();
      return { days: [], firstDay: '', lastDay: '', activeDays: 0, totals: emptyBucket(), index: getStatus() };
    }
  }

  function getBreakdown({ range = 'all', account = '', model = '', includeSubagents = true, accounts = [] } = {}) {
    const db = openReadDb();
    if (!db) return { models: [], accounts: [], index: getStatus() };
    try {
      const bounds = rangeBounds(range);
      const modelFilter = buildFilterSql({ from: bounds.from, to: bounds.to, account, includeSubagents });
      const modelRows = db.prepare(`
        SELECT model,
          COALESCE(SUM(input), 0) AS input,
          COALESCE(SUM(output), 0) AS output,
          COALESCE(SUM(cache_read), 0) AS cache_read,
          COALESCE(SUM(cache_write), 0) AS cache_write,
          COALESCE(SUM(calls), 0) AS calls
        FROM daily_usage ${modelFilter.where}
        GROUP BY model
      `).all(...modelFilter.params);

      const accFilter = buildFilterSql({ from: bounds.from, to: bounds.to, model, includeSubagents });
      const accRows = db.prepare(`
        SELECT account,
          COALESCE(SUM(input), 0) AS input,
          COALESCE(SUM(output), 0) AS output,
          COALESCE(SUM(cache_read), 0) AS cache_read,
          COALESCE(SUM(cache_write), 0) AS cache_write,
          COALESCE(SUM(calls), 0) AS calls
        FROM daily_usage ${accFilter.where}
        GROUP BY account
      `).all(...accFilter.params);

      const nameMap = new Map();
      for (const a of accounts || []) {
        if (a && a.uid) nameMap.set(String(a.uid), a.nickname || a.uid);
      }

      return {
        range,
        models: modelRows
          .map((r) => ({ model: r.model || '未知模型', ...finishBucket(r) }))
          .sort((a, b) => b.total - a.total),
        accounts: accRows
          .map((r) => ({
            account: r.account || '__unowned__',
            nickname: r.account ? (nameMap.get(r.account) || r.account) : '未归属',
            ...finishBucket(r),
          }))
          .sort((a, b) => b.total - a.total),
        index: getStatus(),
      };
    } catch (_) {
      closeReadDb();
      return { models: [], accounts: [], index: getStatus() };
    }
  }

  function closeOfficialDb() {
    officialStmts = null;
    if (!officialDb) return;
    try { officialDb.close(); } catch (_) {}
    officialDb = null;
  }

  function openOfficialDb() {
    if (!dbPath || !fs.existsSync(dbPath)) return null;
    if (officialDb) return officialDb;
    try {
      officialDb = new DatabaseSync(dbPath, { readOnly: true });
      officialDb.exec('PRAGMA busy_timeout = 1500;');
      officialStmts = {
        session: officialDb.prepare('SELECT context_window, title, custom_title FROM sessions WHERE id = ? LIMIT 1'),
        usage: officialDb.prepare('SELECT used, size, updated_at FROM session_usage WHERE session_id = ? LIMIT 1'),
      };
      return officialDb;
    } catch (_) {
      closeOfficialDb();
      return null;
    }
  }


  function getDayBreakdown({ day = '', account = '', model = '', includeSubagents = true } = {}) {
    const cleanDay = String(day || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDay)) return { day: cleanDay, models: [], totals: emptyBucket(), index: getStatus() };
    const db = openReadDb();
    if (!db) return { day: cleanDay, models: [], totals: emptyBucket(), index: getStatus() };
    try {
      const { where, params } = buildFilterSql({ from: cleanDay, to: cleanDay, account, model, includeSubagents });
      const rows = db.prepare(`
        SELECT model,
          COALESCE(SUM(input), 0) AS input,
          COALESCE(SUM(output), 0) AS output,
          COALESCE(SUM(cache_read), 0) AS cache_read,
          COALESCE(SUM(cache_write), 0) AS cache_write,
          COALESCE(SUM(calls), 0) AS calls,
          COALESCE(SUM(cache_over_input), 0) AS cache_over_input
        FROM daily_usage ${where}
        GROUP BY model
      `).all(...params);
      const totalsRaw = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cacheOverInput: 0 };
      const models = rows.map((r) => {
        const b = finishBucket(r);
        totalsRaw.input += b.input;
        totalsRaw.output += b.output;
        totalsRaw.cacheRead += b.cacheRead;
        totalsRaw.cacheWrite += b.cacheWrite;
        totalsRaw.calls += b.calls;
        totalsRaw.cacheOverInput += b.cacheOverInput;
        return { model: r.model || '未知模型', ...b };
      }).sort((a, b) => b.total - a.total);
      return { day: cleanDay, models, totals: finishBucket(totalsRaw), scope: { account, model, includeSubagents }, index: getStatus() };
    } catch (_) {
      closeReadDb();
      return { day: cleanDay, models: [], totals: emptyBucket(), index: getStatus() };
    }
  }

  function getContext(sessionId) {
    const id = String(sessionId || '').trim();
    const unavailable = { available: false, sessionId: id, used: 0, size: 0, pct: null, contextWindow: 0, updatedAt: 0, sessionCache: null, lastTurnCache: null };
    if (!id) return Object.assign({}, unavailable, { sessionId: '' });
    const cached = contextCache.get(id);
    if (cached && Date.now() - cached.at < CONTEXT_CACHE_MS) return cached.data;
    const db = openOfficialDb();
    if (!db) return unavailable;
    let result;
    try {
      let contextWindow = 0;
      let title = '';
      try {
        const sRow = officialStmts.session.get(id);
        if (sRow) {
          contextWindow = Number(sRow.context_window) || 0;
          title = String(sRow.custom_title || sRow.title || '');
        }
      } catch (_) {}
      let used = 0;
      let size = 0;
      let updatedAt = 0;
      let found = false;
      try {
        const uRow = officialStmts.usage.get(id);
        if (uRow) {
          used = Number(uRow.used) || 0;
          size = Number(uRow.size) || 0;
          updatedAt = Number(uRow.updated_at) || 0;
          found = true;
        }
      } catch (_) {}
      const effectiveSize = size > 0 ? size : (contextWindow > 0 ? contextWindow : 0);
      const pct = effectiveSize > 0 ? Math.min(999, Math.round((used / effectiveSize) * 1000) / 10) : null;
      result = {
        available: found || effectiveSize > 0,
        sessionId: id,
        title,
        used,
        size: effectiveSize,
        rawSize: size,
        contextWindow,
        pct,
        updatedAt,
        sessionCache: null,
        lastTurnCache: null,
      };
    } catch (_) {
      closeOfficialDb();
      return unavailable;
    }
    // 双缓存指标（会话累计加权 vs 最近一轮）从本地只读索引补充，与官方上下文结果一起缓存 2s，避免高频轮询重复聚合。
    const idxDb = openReadDb();
    if (idxDb) {
      try {
        const agg = idxDb.prepare(`
          SELECT
            COALESCE(SUM(input), 0) AS input,
            COALESCE(SUM(cache_read), 0) AS cache_read,
            COALESCE(SUM(cache_write), 0) AS cache_write,
            COALESCE(SUM(output), 0) AS output,
            COUNT(*) AS calls
          FROM usage_keys
          WHERE session_id = ? OR parent_session_id = ?
        `).get(id, id);
        if (agg && Number(agg.calls) > 0) {
          result.sessionCache = finishBucket({
            input: Number(agg.input) || 0,
            cache_read: Number(agg.cache_read) || 0,
            cache_write: Number(agg.cache_write) || 0,
            output: Number(agg.output) || 0,
            calls: Number(agg.calls) || 0,
          });
        }
        const latest = idxDb.prepare(`
          SELECT model, timestamp, input, output, cache_read, cache_write
          FROM usage_keys
          WHERE session_id = ?
          ORDER BY timestamp DESC
          LIMIT 1
        `).get(id);
        if (latest) {
          result.lastTurnCache = Object.assign({
            model: String(latest.model || ''),
            timestamp: Number(latest.timestamp) || 0,
          }, finishBucket({
            input: Number(latest.input) || 0,
            cache_read: Number(latest.cache_read) || 0,
            cache_write: Number(latest.cache_write) || 0,
            output: Number(latest.output) || 0,
            calls: 1,
          }));
        }
      } catch (_) {
        closeReadDb();
      }
    }
    if (contextCache.size >= CONTEXT_CACHE_MAX) contextCache.clear();
    contextCache.set(id, { at: Date.now(), data: result });
    return result;
  }

  function loadSessionTitlesForIds(ids) {
    const map = new Map();
    if (!ids.length || !dbPath || !fs.existsSync(dbPath)) return map;
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 1500;');
      const unique = Array.from(new Set(ids.filter(Boolean))).slice(0, 300);
      const placeholders = unique.map(() => '?').join(',');
      if (!placeholders) return map;
      for (const r of db.prepare(`SELECT id, title, custom_title FROM sessions WHERE id IN (${placeholders})`).all(...unique)) {
        const id = String(r.id || '').trim();
        if (id) map.set(id, String(r.custom_title || r.title || '').trim());
      }
    } catch (_) {
      // Optional enrichment only.
    } finally {
      try { db && db.close(); } catch (_) {}
    }
    return map;
  }

  function getRecentRequests({ limit = 150, account = '', model = '', includeSubagents = true, sessionId = '' } = {}) {
    const safeLimit = Math.max(10, Math.min(500, Math.round(Number(limit) || 150)));
    const db = openReadDb();
    if (!db) return { requests: [], totalMatched: 0, index: getStatus() };
    try {
      const clauses = [];
      const params = [];
      if (account === '__unowned__') clauses.push("account = ''");
      else if (account) { clauses.push('account = ?'); params.push(String(account)); }
      if (model) { clauses.push('model = ?'); params.push(String(model)); }
      if (!includeSubagents) clauses.push('is_subagent = 0');
      if (sessionId) { clauses.push('(session_id = ? OR parent_session_id = ?)'); params.push(String(sessionId), String(sessionId)); }
      const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
      const countRow = db.prepare(`SELECT COUNT(*) AS n FROM usage_keys ${where}`).get(...params);
      const rows = db.prepare(`
        SELECT call_key, session_id, parent_session_id, is_subagent, account, model, day, timestamp,
               input, output, cache_read, cache_write, request_id
        FROM usage_keys ${where}
        ORDER BY timestamp DESC
        LIMIT ?
      `).all(...params, safeLimit);
      const titleIds = [];
      for (const r of rows) {
        if (r.parent_session_id) titleIds.push(r.parent_session_id);
        else if (r.session_id) titleIds.push(r.session_id);
      }
      const titles = loadSessionTitlesForIds(titleIds);
      const requests = rows.map((r) => {
        const inp = Number(r.input) || 0;
        const out = Number(r.output) || 0;
        const cr = Number(r.cache_read) || 0;
        const cw = Number(r.cache_write) || 0;
        const crEff = Math.min(cr, inp);
        const ownerSession = r.parent_session_id || r.session_id || '';
        return {
          callKey: r.call_key,
          sessionId: r.session_id || '',
          parentSessionId: r.parent_session_id || '',
          title: titles.get(ownerSession) || titles.get(r.session_id) || '',
          isSubagent: !!r.is_subagent,
          account: r.account || '__unowned__',
          model: r.model || '未知模型',
          day: r.day || '',
          timestamp: Number(r.timestamp) || 0,
          input: inp,
          uncachedInput: Math.max(0, inp - crEff),
          cacheRead: cr,
          cacheWrite: cw,
          output: out,
          total: tokenTotal(inp, out, cw),
          hitRate: hitRate(cr, inp),
          requestId: r.request_id || '',
        };
      });
      return { requests, totalMatched: Number(countRow && countRow.n) || requests.length, index: getStatus() };
    } catch (_) {
      closeReadDb();
      return { requests: [], totalMatched: 0, index: getStatus() };
    }
  }

  function shutdown() {
    stopped = true;
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (worker) {
      try { worker.terminate(); } catch (_) {}
      worker = null;
    }
    closeReadDb();
    closeOfficialDb();
  }

  return {
    indexDbPath,
    getStatus,
    startSync,
    startAutoSync,
    getSummary,
    getActivity,
    getBreakdown,
    getDayBreakdown,
    getRecentRequests,
    getContext,
    shutdown,
  };
}

module.exports = { createUsageIndex, finishBucket, rangeBounds };
