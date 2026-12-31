'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { auditSessionStorage } = require('../scripts/session-storage-audit.js');

test('session-storage-audit classifies files, joins titles, and spots orphans', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-audit-'));
  try {
    const dataRoot = path.join(dir, 'wb');
    const ws = path.join(dataRoot, 'projects', 'proj-1');
    const subDir = path.join(ws, 's1', 'subagents');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(ws, 's1.jsonl'), 'a'.repeat(5000));
    fs.writeFileSync(path.join(subDir, 'c1.jsonl'), 'b'.repeat(2000));
    fs.writeFileSync(path.join(ws, 's2.jsonl'), 'c'.repeat(3000));
    const oldSec = (Date.now() - 120 * 86400000) / 1000;
    fs.utimesSync(path.join(ws, 's2.jsonl'), oldSec, oldSec);

    const dbPath = path.join(dataRoot, 'workbuddy.db');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, custom_title TEXT, cwd TEXT, user_id TEXT, deleted_at TEXT)');
    const ins = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)');
    ins.run('s1', 'Active', 'Renamed Active', 'D:\\proj', 'u1', null);
    ins.run('s2', 'Deleted Old', '', 'D:\\proj', 'u1', '2026-12-01');
    db.close();

    const report = auditSessionStorage({ dataRoot, dbPath, hugeThresholdBytes: 4000 });
    assert.equal(report.ok, true);
    assert.equal(report.totalBytes, 10000);
    assert.equal(report.totalFiles, 3);
    assert.equal(report.reclaimable.deletedOrphanBytes, 3000);
    assert.equal(report.reclaimable.staleOver90dBytes, 3000);
    assert.equal(report.reclaimable.hugeCount, 1);
    assert.equal(report.topSessions[0].title, 'Renamed Active');
    assert.equal(report.topSessions[0].totalBytes, 7000);
    assert.equal(report.topSessions[1].recommend, 'delete_orphan');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('session-storage-audit folds identical cross-account synced copies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-audit-dup-'));
  try {
    const dataRoot = path.join(dir, 'wb');
    const ws1 = path.join(dataRoot, 'projects', 'proj-1');
    const ws2 = path.join(dataRoot, 'projects', 'proj-2');
    fs.mkdirSync(ws1, { recursive: true });
    fs.mkdirSync(ws2, { recursive: true });
    fs.writeFileSync(path.join(ws1, 'dup-a.jsonl'), 'x'.repeat(8000));
    fs.writeFileSync(path.join(ws2, 'dup-b.jsonl'), 'x'.repeat(8000));

    const dbPath = path.join(dataRoot, 'workbuddy.db');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, custom_title TEXT, cwd TEXT, user_id TEXT, deleted_at TEXT)');
    const ins = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)');
    ins.run('dup-a', 'Synced Task', '', 'D:\\proj', 'u1', null);
    ins.run('dup-b', 'Synced Task', '', 'D:\\proj', 'u2', '2026-12-02');
    db.close();

    const report = auditSessionStorage({ dataRoot, dbPath, hugeThresholdBytes: 5000 });
    assert.equal(report.totalBytes, 16000);
    assert.equal(report.uniqueSessions, 1);
    assert.equal(report.topSessions.length, 1);
    assert.equal(report.topSessions[0].copyCount, 2);
    assert.equal(report.topSessions[0].sessionId, 'dup-a'); // prefers non-deleted active copy
    assert.equal(report.reclaimable.duplicateCopyCount, 1);
    assert.equal(report.reclaimable.duplicateCopyBytes, 8000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
