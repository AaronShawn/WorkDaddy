'use strict';

/**
 * Session Storage Audit (WizTree-style read-only breakdown) for WorkDaddy (#10).
 *
 * Strictly read-only: scans `<dataRoot>/projects/` and optionally joins titles
 * from official `workbuddy.db` (opened readOnly: true). Never deletes or alters files.
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_HUGE_BYTES = 10 * 1024 * 1024; // 10 MiB
const DEFAULT_STALE_DAYS = 30;
const DEFAULT_TOP_LIMIT = 30;

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function ageBucketOf(mtimeMs, nowMs) {
  const ageDays = Math.max(0, (nowMs - mtimeMs) / DAY_MS);
  if (ageDays <= 7) return '7d';
  if (ageDays <= 30) return '30d';
  if (ageDays <= 90) return '90d';
  return 'over90d';
}

function loadSessionMeta(dbPath) {
  const meta = new Map();
  if (!dbPath || !fs.existsSync(dbPath)) return meta;
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 2000;');
    const rows = db.prepare('SELECT id, title, custom_title, cwd, user_id, deleted_at FROM sessions').all();
    for (const r of rows) {
      const id = String(r.id || '').trim();
      if (!id) continue;
      meta.set(id, {
        title: String(r.custom_title || r.title || '').trim(),
        cwd: String(r.cwd || '').trim(),
        userId: String(r.user_id || '').trim(),
        deleted: r.deleted_at != null && String(r.deleted_at).trim() !== '',
      });
    }
  } catch (_) {
    // Official DB optional; fall back to filesystem metadata.
  } finally {
    try { db && db.close(); } catch (_) {}
  }
  return meta;
}

function walkFiles(dir, out, maxFiles = 60000, state = { truncated: false }) {
  if (out.length >= maxFiles) { state.truncated = true; return state; }
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return state;
  }
  for (const entry of entries) {
    if (out.length >= maxFiles) { state.truncated = true; return state; }
    if (entry.isSymbolicLink && entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out, maxFiles, state);
    } else if (entry.isFile()) {
      let stat;
      try { stat = fs.statSync(full); } catch (_) { continue; }
      out.push({ path: full, name: entry.name, size: stat.size, mtimeMs: stat.mtimeMs });
    }
  }
  return state;
}

function classifyFile(relPosix) {
  if (/(?:^|\/)subagents\//i.test(relPosix)) return 'subagent';
  if (/\.jsonl$/i.test(relPosix)) return 'main_jsonl';
  if (/\.(png|jpe?g|webp|gif|bmp|svg|mp4|webm|pdf)$/i.test(relPosix)) return 'media';
  if (/\.json$/i.test(relPosix)) return 'metadata';
  return 'other';
}

function extractSessionId(relPosix, fileName) {
  const sub = relPosix.match(/\/([^/]+)\/subagents\//i);
  if (sub && sub[1]) return { sessionId: sub[1], isSubagent: true };
  if (/\.jsonl$/i.test(fileName)) return { sessionId: fileName.slice(0, -6), isSubagent: false };
  return { sessionId: '', isSubagent: false };
}

function auditSessionStorage(options = {}) {
  const dataRoot = String(options.dataRoot || '').trim();
  const dbPath = String(options.dbPath || '').trim();
  const nowMs = options.nowMs || Date.now();
  const hugeThresholdBytes = Number(options.hugeThresholdBytes) || DEFAULT_HUGE_BYTES;
  const staleDays = Number(options.staleDays) || DEFAULT_STALE_DAYS;
  const topLimit = Math.max(5, Math.min(100, Number(options.topLimit) || DEFAULT_TOP_LIMIT));

  const projectsDir = dataRoot ? path.join(dataRoot, 'projects') : '';
  if (!projectsDir || !fs.existsSync(projectsDir)) {
    return {
      ok: true,
      exists: false,
      totalBytes: 0,
      totalFiles: 0,
      totalSizeLabel: '0 B',
      categories: [],
      ageBuckets: [],
      workspaces: [],
      topSessions: [],
      reclaimable: { deletedOrphanBytes: 0, staleOver90dBytes: 0, hugeCount: 0 },
      generatedAt: nowMs,
    };
  }

  const sessionMeta = loadSessionMeta(dbPath);
  const files = [];
  const walkState = walkFiles(projectsDir, files);

  let totalBytes = 0;
  let deletedOrphanBytes = 0;
  let staleOver90dBytes = 0;
  const catMap = new Map();
  const ageMap = new Map([
    ['7d', { key: '7d', label: '近 7 天', bytes: 0, files: 0 }],
    ['30d', { key: '30d', label: '8–30 天', bytes: 0, files: 0 }],
    ['90d', { key: '90d', label: '31–90 天', bytes: 0, files: 0 }],
    ['over90d', { key: 'over90d', label: '90 天以上', bytes: 0, files: 0 }],
  ]);
  const wsMap = new Map();
  const sessionAgg = new Map();

  for (const f of files) {
    const rel = path.relative(projectsDir, f.path).split(path.sep).join('/');
    const wsKey = rel.includes('/') ? rel.split('/')[0] : '(根目录)';
    const cat = classifyFile(rel);
    const age = ageBucketOf(f.mtimeMs, nowMs);
    const { sessionId, isSubagent } = extractSessionId(rel, f.name);
    const meta = sessionId ? sessionMeta.get(sessionId) : null;

    totalBytes += f.size;

    const cRow = catMap.get(cat) || { key: cat, bytes: 0, files: 0 };
    cRow.bytes += f.size;
    cRow.files += 1;
    catMap.set(cat, cRow);

    const aRow = ageMap.get(age);
    aRow.bytes += f.size;
    aRow.files += 1;

    const wRow = wsMap.get(wsKey) || { workspace: wsKey, cwd: (meta && meta.cwd) || '', bytes: 0, files: 0, sessions: new Set() };
    wRow.bytes += f.size;
    wRow.files += 1;
    if (!wRow.cwd && meta && meta.cwd) wRow.cwd = meta.cwd;
    if (sessionId) wRow.sessions.add(sessionId);
    wsMap.set(wsKey, wRow);

    if (age === 'over90d') staleOver90dBytes += f.size;
    if (meta && meta.deleted) deletedOrphanBytes += f.size;

    if (sessionId) {
      const sRow = sessionAgg.get(sessionId) || {
        sessionId,
        title: (meta && meta.title) || '',
        cwd: (meta && meta.cwd) || '',
        workspace: wsKey,
        deleted: !!(meta && meta.deleted),
        mainBytes: 0,
        subagentBytes: 0,
        totalBytes: 0,
        files: 0,
        lastModifiedAt: 0,
      };
      if (isSubagent) sRow.subagentBytes += f.size;
      else sRow.mainBytes += f.size;
      sRow.totalBytes += f.size;
      sRow.files += 1;
      if (f.mtimeMs > sRow.lastModifiedAt) sRow.lastModifiedAt = f.mtimeMs;
      sessionAgg.set(sessionId, sRow);
    }
  }

  const catLabels = {
    main_jsonl: '主会话记录 (.jsonl)',
    subagent: '子代理记录 (subagents/)',
    media: '图片/音视频/PDF',
    metadata: '元数据 (.json)',
    other: '其他文件',
  };

  const categories = [...catMap.values()]
    .map((c) => ({
      ...c,
      label: catLabels[c.key] || c.key,
      pct: totalBytes > 0 ? Math.round((c.bytes / totalBytes) * 1000) / 10 : 0,
      sizeLabel: formatBytes(c.bytes),
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const ageBuckets = [...ageMap.values()].map((a) => ({
    ...a,
    pct: totalBytes > 0 ? Math.round((a.bytes / totalBytes) * 1000) / 10 : 0,
    sizeLabel: formatBytes(a.bytes),
  }));

  const workspaces = [...wsMap.values()]
    .map((w) => ({
      workspace: w.workspace,
      cwd: w.cwd,
      bytes: w.bytes,
      files: w.files,
      sessions: w.sessions.size,
      pct: totalBytes > 0 ? Math.round((w.bytes / totalBytes) * 1000) / 10 : 0,
      sizeLabel: formatBytes(w.bytes),
    }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 20);

  const allSessions = [...sessionAgg.values()].sort((a, b) => b.totalBytes - a.totalBytes);
  const hugeCount = allSessions.filter((s) => s.totalBytes >= hugeThresholdBytes).length;

  // Group identical cross-account synced copies so Top 20 never shows duplicate identical rows.
  const dedupedSessions = [];
  const dupMap = new Map();
  let duplicateCopyBytes = 0;
  let duplicateCopyCount = 0;
  for (const s of allSessions) {
    const cleanTitle = (s.title || '').trim();
    const ageDays = Math.max(0, Math.round((nowMs - s.lastModifiedAt) / DAY_MS));
    const sig = cleanTitle ? `${cleanTitle}|${s.mainBytes}|${s.subagentBytes}` : `${s.sessionId}`;
    const existing = dupMap.get(sig);
    if (existing) {
      existing.copyCount += 1;
      existing.copyIds.push(s.sessionId);
      existing.combinedBytes += s.totalBytes;
      duplicateCopyBytes += s.totalBytes;
      duplicateCopyCount += 1;
      if (s.deleted && !existing.hasDeletedCopy) existing.hasDeletedCopy = true;
      if (!s.deleted && existing.deleted) {
        // Prefer the active non-deleted copy and adopt its full metadata so age/workspace recommendations match.
        existing.sessionId = s.sessionId;
        existing.deleted = false;
        existing.workspace = s.workspace;
        existing.lastModifiedAt = s.lastModifiedAt;
        existing.ageDays = ageDays;
        existing.mainBytes = s.mainBytes;
        existing.subagentBytes = s.subagentBytes;
        existing.totalBytes = s.totalBytes;
      }
    } else {
      const entry = {
        ...s,
        ageDays,
        copyCount: 1,
        copyIds: [s.sessionId],
        combinedBytes: s.totalBytes,
        hasDeletedCopy: s.deleted,
      };
      dupMap.set(sig, entry);
      dedupedSessions.push(entry);
    }
  }

  const topSessions = dedupedSessions.slice(0, topLimit).map((s) => ({
    ...s,
    pct: totalBytes > 0 ? Math.round((s.totalBytes / totalBytes) * 1000) / 10 : 0,
    combinedPct: totalBytes > 0 ? Math.round((s.combinedBytes / totalBytes) * 1000) / 10 : 0,
    sizeLabel: formatBytes(s.totalBytes),
    combinedSizeLabel: formatBytes(s.combinedBytes),
    isHuge: s.totalBytes >= hugeThresholdBytes,
    isStale: (nowMs - s.lastModifiedAt) / DAY_MS >= staleDays,
    recommend: s.deleted ? 'delete_orphan' : (s.totalBytes >= hugeThresholdBytes && (nowMs - s.lastModifiedAt) / DAY_MS >= staleDays ? 'archive' : 'keep'),
  }));

  return {
    ok: true,
    exists: true,
    totalBytes,
    totalFiles: files.length,
    scannedFiles: files.length,
    truncated: walkState.truncated,
    totalSessions: allSessions.length,
    uniqueSessions: dedupedSessions.length,
    totalSizeLabel: formatBytes(totalBytes),
    categories,
    ageBuckets,
    workspaces,
    topSessions,
    reclaimable: {
      deletedOrphanBytes,
      deletedOrphanLabel: formatBytes(deletedOrphanBytes),
      duplicateCopyBytes,
      duplicateCopyLabel: formatBytes(duplicateCopyBytes),
      duplicateCopyCount,
      staleOver90dBytes,
      staleOver90dLabel: formatBytes(staleOver90dBytes),
      hugeCount,
    },
    generatedAt: nowMs,
  };
}

module.exports = {
  auditSessionStorage,
  formatBytes,
};
