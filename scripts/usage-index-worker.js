'use strict';

/**
 * Background worker for all-time incremental WorkBuddy usage indexing.
 *
 * Writes strictly to WorkDaddy's own usage-index.sqlite inside DATA_DIR.
 * Never modifies official workbuddy.db (opened read-only for session owners).
 * Uses streaming chunked reads so multi-GB JSONL histories stay low-memory
 * and never block the daemon HTTP/CDP event loop.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { workerData, parentPort } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const {
  INDEX_VERSION,
  extractCallFromLine,
  parseSubagentInfo,
  sessionRoot,
  walkJsonlFiles,
  computeHeadHash,
  computeWindowHash,
} = require('./usage-normalize.js');

const CHUNK_BYTES = 1024 * 1024;
const COMMIT_BATCH_FILES = 16;

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -16000;
    PRAGMA mmap_size = 268435456;

    CREATE TABLE IF NOT EXISTS index_meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS indexed_files (
      rel_path TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      is_subagent INTEGER NOT NULL DEFAULT 0,
      parent_session_id TEXT NOT NULL DEFAULT '',
      size INTEGER NOT NULL,
      mtime_ms REAL NOT NULL,
      offset INTEGER NOT NULL DEFAULT 0,
      head_hash TEXT NOT NULL DEFAULT '',
      tail_hash TEXT NOT NULL DEFAULT '',
      parsed_lines INTEGER NOT NULL DEFAULT 0,
      usage_rows INTEGER NOT NULL DEFAULT 0,
      bad_json INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS usage_keys (
      call_key TEXT PRIMARY KEY,
      digest TEXT NOT NULL,
      occurrence INTEGER NOT NULL,
      session_id TEXT NOT NULL DEFAULT '',
      parent_session_id TEXT NOT NULL DEFAULT '',
      is_subagent INTEGER NOT NULL DEFAULT 0,
      account TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      day TEXT NOT NULL DEFAULT '',
      timestamp INTEGER NOT NULL DEFAULT 0,
      input INTEGER NOT NULL DEFAULT 0,
      output INTEGER NOT NULL DEFAULT 0,
      cache_read INTEGER NOT NULL DEFAULT 0,
      cache_write INTEGER NOT NULL DEFAULT 0,
      cache_over_input INTEGER NOT NULL DEFAULT 0,
      request_id TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS file_usage_refs (
      rel_path TEXT NOT NULL,
      call_key TEXT NOT NULL,
      digest TEXT NOT NULL,
      occurrence INTEGER NOT NULL,
      account TEXT NOT NULL DEFAULT '',
      session_id TEXT NOT NULL DEFAULT '',
      parent_session_id TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (rel_path, call_key)
    );

    CREATE INDEX IF NOT EXISTS idx_refs_call_key ON file_usage_refs(call_key);
    CREATE INDEX IF NOT EXISTS idx_refs_rel_digest ON file_usage_refs(rel_path, digest);

    CREATE TABLE IF NOT EXISTS daily_usage (
      day TEXT NOT NULL,
      account TEXT NOT NULL,
      model TEXT NOT NULL,
      is_subagent INTEGER NOT NULL,
      input INTEGER NOT NULL DEFAULT 0,
      output INTEGER NOT NULL DEFAULT 0,
      cache_read INTEGER NOT NULL DEFAULT 0,
      cache_write INTEGER NOT NULL DEFAULT 0,
      calls INTEGER NOT NULL DEFAULT 0,
      cache_over_input INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, account, model, is_subagent)
    );

    CREATE INDEX IF NOT EXISTS idx_daily_day ON daily_usage(day);
    CREATE INDEX IF NOT EXISTS idx_daily_account ON daily_usage(account);
    CREATE INDEX IF NOT EXISTS idx_usage_keys_session ON usage_keys(session_id);
    CREATE INDEX IF NOT EXISTS idx_usage_keys_ts ON usage_keys(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_usage_keys_parent_session ON usage_keys(parent_session_id);

    CREATE TABLE IF NOT EXISTS session_owners (
      session_id TEXT PRIMARY KEY,
      account TEXT NOT NULL
    );
  `);
  // Seamless column migration for v1 indexes created before tail_hash / ref attribution were added.
  try { db.exec("ALTER TABLE indexed_files ADD COLUMN tail_hash TEXT NOT NULL DEFAULT ''"); } catch (_) {}
  try { db.exec("ALTER TABLE file_usage_refs ADD COLUMN account TEXT NOT NULL DEFAULT ''"); } catch (_) {}
  try { db.exec("ALTER TABLE file_usage_refs ADD COLUMN session_id TEXT NOT NULL DEFAULT ''"); } catch (_) {}
  try { db.exec("ALTER TABLE file_usage_refs ADD COLUMN parent_session_id TEXT NOT NULL DEFAULT ''"); } catch (_) {}
}

function normalizeAccountId(raw, accountAliases) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (accountAliases && Object.prototype.hasOwnProperty.call(accountAliases, value) && accountAliases[value]) {
    return String(accountAliases[value]).trim();
  }
  return value;
}

function computeOwnersFingerprint(owners) {
  if (!owners || !owners.size) return '';
  const pairs = [];
  for (const [id, uid] of owners.entries()) pairs.push(id + ':' + uid);
  pairs.sort();
  return owners.size + ':' + createHash('sha256').update(pairs.join('\n')).digest('hex').slice(0, 16);
}

function computeOwnersSourceSignature(dbPath, accountAliases) {
  let stat = 'missing';
  try {
    const st = fs.statSync(dbPath);
    stat = st.size + ':' + Math.round(st.mtimeMs);
  } catch (_) {}
  let aliasSig = '';
  if (accountAliases && typeof accountAliases === 'object') {
    const keys = Object.keys(accountAliases).sort();
    const pairs = keys.map((key) => key + '=' + accountAliases[key]);
    aliasSig = keys.length + ':' + createHash('sha256').update(pairs.join('\n')).digest('hex').slice(0, 16);
  }
  return createHash('sha256').update(stat + '|' + aliasSig).digest('hex').slice(0, 16);
}

function loadCachedSessionOwners(stmts) {
  const owners = new Map();
  try {
    for (const row of stmts.sessionOwners.all()) {
      const id = String(row.session_id || '').trim();
      const uid = String(row.account || '').trim();
      if (id && uid) owners.set(id, uid);
    }
  } catch (_) {}
  return owners;
}

function saveSessionOwners(db, stmts, owners, sourceSig) {
  db.exec('BEGIN');
  try {
    stmts.clearSessionOwners.run();
    for (const [id, uid] of owners.entries()) stmts.insertSessionOwner.run(id, uid);
    setMeta(stmts.setMeta, 'owners_source_fingerprint', sourceSig);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function loadSessionOwners(dbPath, accountAliases) {
  const owners = new Map();
  if (!dbPath || !fs.existsSync(dbPath)) return owners;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 3000;');
    for (const row of db.prepare('SELECT id, user_id FROM sessions WHERE deleted_at IS NULL').all()) {
      const id = String(row.id || '').trim();
      const uid = normalizeAccountId(row.user_id, accountAliases);
      if (id && uid) owners.set(id, uid);
    }
  } catch (_) {
    // Official DB may be absent or temporarily unavailable; index proceeds gracefully.
  } finally {
    try { db && db.close(); } catch (_) {}
  }
  return owners;
}

function setMeta(stmt, key, value) {
  stmt.run(String(key), String(value === undefined || value === null ? '' : value));
}

function createStatements(db) {
  return {
    getMeta: db.prepare('SELECT value FROM index_meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO index_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    getFile: db.prepare('SELECT * FROM indexed_files WHERE rel_path = ?'),
    allFileRows: db.prepare('SELECT * FROM indexed_files'),
    allFiles: db.prepare('SELECT rel_path FROM indexed_files'),
    sessionOwners: db.prepare('SELECT session_id, account FROM session_owners'),
    clearSessionOwners: db.prepare('DELETE FROM session_owners'),
    insertSessionOwner: db.prepare('INSERT INTO session_owners(session_id, account) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET account = excluded.account'),
    upsertFile: db.prepare(`
      INSERT INTO indexed_files(rel_path, session_id, is_subagent, parent_session_id, size, mtime_ms, offset, head_hash, tail_hash, parsed_lines, usage_rows, bad_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(rel_path) DO UPDATE SET
        session_id = excluded.session_id,
        is_subagent = excluded.is_subagent,
        parent_session_id = excluded.parent_session_id,
        size = excluded.size,
        mtime_ms = excluded.mtime_ms,
        offset = excluded.offset,
        head_hash = excluded.head_hash,
        tail_hash = excluded.tail_hash,
        parsed_lines = excluded.parsed_lines,
        usage_rows = excluded.usage_rows,
        bad_json = excluded.bad_json,
        updated_at = excluded.updated_at
    `),
    deleteFile: db.prepare('DELETE FROM indexed_files WHERE rel_path = ?'),
    getRefsByFile: db.prepare('SELECT call_key FROM file_usage_refs WHERE rel_path = ?'),
    getRefDigestMax: db.prepare('SELECT digest, MAX(occurrence) AS max_occ FROM file_usage_refs WHERE rel_path = ? GROUP BY digest'),
    insertRef: db.prepare(`
      INSERT INTO file_usage_refs(rel_path, call_key, digest, occurrence, account, session_id, parent_session_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(rel_path, call_key) DO UPDATE SET
        account = CASE WHEN excluded.account != '' THEN excluded.account ELSE file_usage_refs.account END,
        session_id = CASE WHEN excluded.session_id != '' THEN excluded.session_id ELSE file_usage_refs.session_id END,
        parent_session_id = CASE WHEN excluded.parent_session_id != '' THEN excluded.parent_session_id ELSE file_usage_refs.parent_session_id END
    `),
    deleteRefsByFile: db.prepare('DELETE FROM file_usage_refs WHERE rel_path = ?'),
    countRefsByKey: db.prepare('SELECT COUNT(*) AS n FROM file_usage_refs WHERE call_key = ?'),
    bestSurvivingRef: db.prepare(`
      SELECT account, session_id, parent_session_id
      FROM file_usage_refs
      WHERE call_key = ?
      ORDER BY (account != '') DESC, rel_path ASC
      LIMIT 1
    `),
    getKey: db.prepare('SELECT * FROM usage_keys WHERE call_key = ?'),
    insertKey: db.prepare(`
      INSERT INTO usage_keys(call_key, digest, occurrence, session_id, parent_session_id, is_subagent, account, model, day, timestamp, input, output, cache_read, cache_write, cache_over_input, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertKeyIgnore: db.prepare(`
      INSERT INTO usage_keys(call_key, digest, occurrence, session_id, parent_session_id, is_subagent, account, model, day, timestamp, input, output, cache_read, cache_write, cache_over_input, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(call_key) DO NOTHING
    `),
    updateKeyOwner: db.prepare('UPDATE usage_keys SET account = ?, session_id = ?, parent_session_id = ? WHERE call_key = ?'),
    deleteKey: db.prepare('DELETE FROM usage_keys WHERE call_key = ?'),
    addDaily: db.prepare(`
      INSERT INTO daily_usage(day, account, model, is_subagent, input, output, cache_read, cache_write, calls, cache_over_input)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day, account, model, is_subagent) DO UPDATE SET
        input = MAX(0, daily_usage.input + excluded.input),
        output = MAX(0, daily_usage.output + excluded.output),
        cache_read = MAX(0, daily_usage.cache_read + excluded.cache_read),
        cache_write = MAX(0, daily_usage.cache_write + excluded.cache_write),
        calls = MAX(0, daily_usage.calls + excluded.calls),
        cache_over_input = MAX(0, daily_usage.cache_over_input + excluded.cache_over_input)
    `),
    deleteEmptyDaily: db.prepare('DELETE FROM daily_usage WHERE calls <= 0 AND input <= 0 AND output <= 0 AND cache_write <= 0'),
    statsSummary: db.prepare('SELECT COUNT(*) AS n, MIN(NULLIF(day, \'\')) AS first_day, MAX(NULLIF(day, \'\')) AS last_day FROM usage_keys'),
    refsTotal: db.prepare('SELECT COUNT(*) AS n FROM file_usage_refs'),
    badJsonTotal: db.prepare('SELECT COALESCE(SUM(bad_json), 0) AS n FROM indexed_files'),
    unknownOwnerKeys: db.prepare("SELECT call_key, session_id, parent_session_id, is_subagent, account, model, day, input, output, cache_read, cache_write, cache_over_input FROM usage_keys WHERE account = ''"),
  };
}

// Aggregate daily_usage deltas per transaction so a batch with many calls in the
// same (day, account, model, is_subagent) bucket performs one upsert instead of one per call.
function createDailyQueue() {
  const deltas = new Map();
  return {
    add(row, sign) {
      const day = row.day || '';
      const account = row.account || '';
      const model = row.model || '';
      const isSubagent = row.is_subagent ? 1 : 0;
      const key = day + '\u0001' + account + '\u0001' + model + '\u0001' + isSubagent;
      let item = deltas.get(key);
      if (!item) {
        item = { day, account, model, isSubagent, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cacheOverInput: 0 };
        deltas.set(key, item);
      }
      item.input += sign * (Number(row.input) || 0);
      item.output += sign * (Number(row.output) || 0);
      item.cacheRead += sign * (Number(row.cache_read) || 0);
      item.cacheWrite += sign * (Number(row.cache_write) || 0);
      item.calls += sign;
      item.cacheOverInput += sign * (row.cache_over_input ? 1 : 0);
    },
    flush(stmts) {
      for (const item of deltas.values()) {
        stmts.addDaily.run(item.day, item.account, item.model, item.isSubagent, item.input, item.output, item.cacheRead, item.cacheWrite, item.calls, item.cacheOverInput);
      }
      deltas.clear();
    },
  };
}

function removeFileContribution(stmts, relPath, dailyQueue) {
  const refs = stmts.getRefsByFile.all(relPath);
  if (refs.length) {
    stmts.deleteRefsByFile.run(relPath);
    for (const ref of refs) {
      const remaining = stmts.countRefsByKey.get(ref.call_key);
      const existing = stmts.getKey.get(ref.call_key);
      if (remaining && Number(remaining.n) > 0) {
        if (existing) {
          const survivor = stmts.bestSurvivingRef.get(ref.call_key);
          if (survivor && (survivor.account || '') !== (existing.account || '') && survivor.account) {
            dailyQueue.add(existing, -1);
            stmts.updateKeyOwner.run(
              survivor.account || '',
              survivor.session_id || existing.session_id || '',
              survivor.parent_session_id || existing.parent_session_id || '',
              ref.call_key
            );
            dailyQueue.add({ ...existing, account: survivor.account || '' }, 1);
          }
        }
        continue;
      }
      if (existing) {
        dailyQueue.add(existing, -1);
        stmts.deleteKey.run(ref.call_key);
      }
    }
  }
  stmts.deleteFile.run(relPath);
}

function resolveAccount(owners, sessionId, parentSessionId, accountHint, accountAliases) {
  const hint = normalizeAccountId(accountHint, accountAliases);
  if (hint) return hint;
  if (sessionId && owners.has(sessionId)) return owners.get(sessionId);
  if (parentSessionId && owners.has(parentSessionId)) return owners.get(parentSessionId);
  return '';
}

/**
 * Stream complete lines starting at byte `startOffset`.
 * Returns { nextOffset, parsedLines, usageRows, badJson, calls }.
 * Incomplete trailing line at EOF is intentionally deferred to the next sync.
 */
function streamNewLines(filePath, startOffset, fileSize, meta, occMap) {
  const calls = [];
  let parsedLines = 0;
  let usageRows = 0;
  let badJson = 0;
  let currentOffset = startOffset;
  let carry = null;

  const handleLine = (lineBuf) => {
    if (!lineBuf || lineBuf.length === 0) return;
    let blank = true;
    for (let i = 0; i < lineBuf.length; i++) {
      if (lineBuf[i] > 32) { blank = false; break; }
    }
    if (blank) return;
    parsedLines++;
    const res = extractCallFromLine(lineBuf, meta);
    if (res.status === 'bad_json') {
      badJson++;
      return;
    }
    if (res.status === 'call') {
      usageRows++;
      const occ = (occMap.get(res.digest) || 0) + 1;
      occMap.set(res.digest, occ);
      calls.push({ ...res, occurrence: occ, callKey: res.digest + ':' + occ });
    }
  };

  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const readBuf = Buffer.allocUnsafe(CHUNK_BYTES);
    let pos = startOffset;

    while (pos < fileSize) {
      const toRead = Math.min(CHUNK_BYTES, fileSize - pos);
      const bytesRead = fs.readSync(fd, readBuf, 0, toRead, pos);
      if (bytesRead <= 0) break;
      pos += bytesRead;

      const slice = readBuf.subarray(0, bytesRead);
      let lineStart = 0;
      if (carry) {
        const nl = slice.indexOf(10, 0);
        if (nl === -1) {
          const merged = Buffer.allocUnsafe(carry.length + bytesRead);
          carry.copy(merged, 0);
          slice.copy(merged, carry.length);
          carry = merged;
          continue;
        }
        const firstLine = Buffer.allocUnsafe(carry.length + nl);
        carry.copy(firstLine, 0);
        slice.copy(firstLine, carry.length, 0, nl);
        carry = null;
        currentOffset += firstLine.length + 1;
        handleLine(firstLine);
        lineStart = nl + 1;
      }
      while (true) {
        const nl = slice.indexOf(10, lineStart);
        if (nl === -1) break;
        const lineBuf = slice.subarray(lineStart, nl);
        lineStart = nl + 1;
        currentOffset += lineBuf.length + 1;
        handleLine(lineBuf);
      }
      if (lineStart < bytesRead) carry = Buffer.from(slice.subarray(lineStart));
    }
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }

  return { nextOffset: currentOffset, parsedLines, usageRows, badJson, calls };
}

function post(msg) {
  if (parentPort) parentPort.postMessage(msg);
}

function run() {
  const startedAt = Date.now();
  const {
    dataRoot,
    dbPath,
    indexDbPath,
    accountAliases = null,
    forceRebuild = false,
  } = workerData;

  fs.mkdirSync(path.dirname(indexDbPath), { recursive: true });
  const db = new DatabaseSync(indexDbPath);
  initSchema(db);
  const stmts = createStatements(db);

  const prevVersionRow = stmts.getMeta.get('version');
  const prevVersion = prevVersionRow ? Number(prevVersionRow.value) : 0;
  if (forceRebuild || prevVersion !== INDEX_VERSION) {
    db.exec(`
      DELETE FROM daily_usage;
      DELETE FROM file_usage_refs;
      DELETE FROM usage_keys;
      DELETE FROM indexed_files;
      DELETE FROM session_owners;
    `);
    setMeta(stmts.setMeta, 'version', INDEX_VERSION);
  }

  const root = sessionRoot(dataRoot);
  const ownerSourceSig = computeOwnersSourceSignature(dbPath, accountAliases);
  const prevOwnerSourceRow = stmts.getMeta.get('owners_source_fingerprint');
  const prevOwnerSourceSig = prevOwnerSourceRow ? String(prevOwnerSourceRow.value || '') : '';
  let owners;
  if (!forceRebuild && prevOwnerSourceSig && prevOwnerSourceSig === ownerSourceSig) {
    owners = loadCachedSessionOwners(stmts);
  } else {
    owners = loadSessionOwners(dbPath, accountAliases);
    saveSessionOwners(db, stmts, owners, ownerSourceSig);
  }
  const ownersFingerprint = computeOwnersFingerprint(owners);
  const prevOwnersFingerprintRow = stmts.getMeta.get('owners_fingerprint');
  const prevOwnersFingerprint = prevOwnersFingerprintRow ? String(prevOwnersFingerprintRow.value || '') : '';
  const diskFiles = walkJsonlFiles(root, 50000);
  const indexedMap = new Map();
  for (const row of stmts.allFileRows.all()) indexedMap.set(row.rel_path, row);

  const presentSet = new Set();
  const toProcess = [];
  let skippedInitial = 0;
  for (const item of diskFiles) {
    const relPath = path.relative(root, item.path).split(path.sep).join('/');
    presentSet.add(relPath);
    const prev = indexedMap.get(relPath);
    if (prev && prev.size === item.size && prev.mtime_ms === item.mtimeMs) {
      skippedInitial++;
      continue;
    }
    toProcess.push({ ...item, relPath, prev: prev || null });
  }
  // Process newest changed files first so recent/today totals appear immediately.
  toProcess.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const totalFiles = diskFiles.length;
  setMeta(stmts.setMeta, 'status', 'building');
  setMeta(stmts.setMeta, 'files_total', totalFiles);
  setMeta(stmts.setMeta, 'files_done', skippedInitial);
  setMeta(stmts.setMeta, 'last_error', '');

  post({ type: 'progress', filesDone: skippedInitial, filesTotal: totalFiles, status: 'building' });

  // Reconcile deleted files first (upstream deletion policy).
  const existingRelPaths = Array.from(indexedMap.keys());
  const deletedRelPaths = existingRelPaths.filter((p) => !presentSet.has(p));
  if (deletedRelPaths.length) {
    const dailyQueue = createDailyQueue();
    db.exec('BEGIN');
    try {
      for (const rel of deletedRelPaths) removeFileContribution(stmts, rel, dailyQueue);
      dailyQueue.flush(stmts);
      stmts.deleteEmptyDaily.run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  let filesDone = skippedInitial;
  let parsedFiles = 0;
  let appendedFiles = 0;
  let skippedFiles = skippedInitial;
  const now = Date.now();

  for (let i = 0; i < toProcess.length; i += COMMIT_BATCH_FILES) {
    const batch = toProcess.slice(i, i + COMMIT_BATCH_FILES);
    // Perform all file I/O and JSONL streaming outside the SQLite write transaction.
    const prepared = [];
    for (const file of batch) {
      const prev = file.prev;

      const sessionId = path.basename(file.path, '.jsonl');
      const sub = parseSubagentInfo(file.relPath);
      const headHash = computeHeadHash(file.path);

      let startOffset = 0;
      let baseParsed = 0;
      let baseUsage = 0;
      let baseBad = 0;
      const occMap = new Map();

      const canAppend = prev
        && prev.offset > 0
        && prev.size < file.size
        && prev.head_hash
        && prev.head_hash === headHash
        && (!prev.tail_hash || prev.tail_hash === computeWindowHash(file.path, prev.offset));

      if (canAppend) {
        startOffset = prev.offset;
        baseParsed = prev.parsed_lines;
        baseUsage = prev.usage_rows;
        baseBad = prev.bad_json;
        for (const row of stmts.getRefDigestMax.all(file.relPath)) {
          occMap.set(row.digest, Number(row.max_occ) || 0);
        }
      }

      const streamed = streamNewLines(
        file.path,
        startOffset,
        file.size,
        { sessionId, isSubagent: sub.isSubagent, parentSessionId: sub.parentSessionId },
        occMap
      );
      const tailHash = computeWindowHash(file.path, streamed.nextOffset);
      prepared.push({
        skip: false,
        file,
        prev,
        canAppend,
        sessionId,
        sub,
        headHash,
        tailHash,
        baseParsed,
        baseUsage,
        baseBad,
        streamed,
      });
    }

    const dailyQueue = createDailyQueue();
    db.exec('BEGIN');
    try {
      for (const item of prepared) {
        const { file, prev, canAppend, sessionId, sub, headHash, tailHash, baseParsed, baseUsage, baseBad, streamed } = item;
        if (canAppend) {
          appendedFiles++;
        } else {
          if (prev) removeFileContribution(stmts, file.relPath, dailyQueue);
          parsedFiles++;
        }

        for (const call of streamed.calls) {
          const account = resolveAccount(owners, call.sessionId, call.parentSessionId, call.accountHint, accountAliases);
          const inserted = stmts.insertKeyIgnore.run(
            call.callKey, call.digest, call.occurrence,
            call.sessionId, call.parentSessionId, call.isSubagent,
            account, call.model, call.day, call.timestamp,
            call.input, call.output, call.cacheRead, call.cacheWrite,
            call.cacheOverInput, call.requestId
          );
          if (inserted && inserted.changes > 0) {
            dailyQueue.add({
              day: call.day,
              account,
              model: call.model,
              is_subagent: call.isSubagent,
              input: call.input,
              output: call.output,
              cache_read: call.cacheRead,
              cache_write: call.cacheWrite,
              cache_over_input: call.cacheOverInput,
            }, 1);
          } else {
            const existing = stmts.getKey.get(call.callKey);
            if (existing && !existing.account && account) {
              // Upgrade attribution when a synced copy links to a known session row.
              dailyQueue.add(existing, -1);
              stmts.updateKeyOwner.run(account, call.sessionId, call.parentSessionId, call.callKey);
              dailyQueue.add({ ...existing, account }, 1);
            }
          }
          stmts.insertRef.run(file.relPath, call.callKey, call.digest, call.occurrence, account, call.sessionId, call.parentSessionId);
        }

        stmts.upsertFile.run(
          file.relPath, sessionId, sub.isSubagent ? 1 : 0, sub.parentSessionId,
          file.size, file.mtimeMs, streamed.nextOffset, headHash, tailHash,
          baseParsed + streamed.parsedLines, baseUsage + streamed.usageRows, baseBad + streamed.badJson, now
        );
        filesDone++;
      }
      dailyQueue.flush(stmts);
      setMeta(stmts.setMeta, 'files_done', filesDone);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    post({ type: 'progress', filesDone, filesTotal: totalFiles, status: 'building' });
  }

  // Re-attribute previously unowned calls only when workbuddy.db sessions mapping changed.
  if (owners.size && (forceRebuild || ownersFingerprint !== prevOwnersFingerprint)) {
    const unowned = stmts.unknownOwnerKeys.all();
    if (unowned.length) {
      const dailyQueue = createDailyQueue();
      db.exec('BEGIN');
      try {
        for (const row of unowned) {
          const acc = resolveAccount(owners, row.session_id, row.parent_session_id, '', accountAliases);
          if (!acc) continue;
          dailyQueue.add(row, -1);
          stmts.updateKeyOwner.run(acc, row.session_id, row.parent_session_id, row.call_key);
          dailyQueue.add({ ...row, account: acc }, 1);
        }
        dailyQueue.flush(stmts);
        stmts.deleteEmptyDaily.run();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  const statsRow = stmts.statsSummary.get() || {};
  const refsRow = stmts.refsTotal.get() || {};
  const badRow = stmts.badJsonTotal.get() || {};
  const uniqueCalls = Number(statsRow.n) || 0;
  const totalRefs = Number(refsRow.n) || 0;
  const duplicateRefs = Math.max(0, totalRefs - uniqueCalls);
  const durationMs = Date.now() - startedAt;

  db.exec('BEGIN');
  try {
    setMeta(stmts.setMeta, 'status', 'ready');
    setMeta(stmts.setMeta, 'files_done', filesDone);
    setMeta(stmts.setMeta, 'files_total', totalFiles);
    setMeta(stmts.setMeta, 'coverage_start', statsRow.first_day || '');
    setMeta(stmts.setMeta, 'coverage_end', statsRow.last_day || '');
    setMeta(stmts.setMeta, 'last_sync_at', Date.now());
    setMeta(stmts.setMeta, 'last_duration_ms', durationMs);
    setMeta(stmts.setMeta, 'unique_calls', uniqueCalls);
    setMeta(stmts.setMeta, 'duplicate_refs', duplicateRefs);
    setMeta(stmts.setMeta, 'parse_errors', Number(badRow.n) || 0);
    setMeta(stmts.setMeta, 'owners_fingerprint', ownersFingerprint);
    setMeta(stmts.setMeta, 'last_error', '');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  db.close();
  post({
    type: 'done',
    status: 'ready',
    filesDone,
    filesTotal: totalFiles,
    parsedFiles,
    appendedFiles,
    skippedFiles,
    deletedFiles: deletedRelPaths.length,
    uniqueCalls,
    duplicateRefs,
    coverageStart: statsRow.first_day || '',
    coverageEnd: statsRow.last_day || '',
    durationMs,
  });
}

try {
  run();
} catch (error) {
  const msg = String((error && error.message) || error || 'unknown worker error');
  try {
    if (workerData && workerData.indexDbPath) {
      const db = new DatabaseSync(workerData.indexDbPath);
      initSchema(db);
      const setMetaStmt = db.prepare('INSERT INTO index_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      setMetaStmt.run('status', 'error');
      setMetaStmt.run('last_error', msg.slice(0, 300));
      db.close();
    }
  } catch (_) {}
  post({ type: 'error', error: msg });
  process.exitCode = 1;
}
