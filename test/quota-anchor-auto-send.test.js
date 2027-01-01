'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const daemon = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');

function fixture(settings, options = {}) {
  const start = daemon.indexOf('// 额度重置锚点：免费模型额度按 24 小时固定窗口计时');
  const end = daemon.indexOf('function buildAskRuleBlock()');
  assert.ok(start > 0 && end > start, 'quota anchor section found');
  let current = JSON.parse(JSON.stringify(settings || {}));
  const calls = [];
  const logs = [];
  const ctx = {
    PROFILE: { kind: 'workbuddy' },
    cdp: { connected: true },
    Date,
    log: (line) => logs.push(String(line)),
    readWorkbuddySettings: () => JSON.parse(JSON.stringify(current)),
    writeWorkbuddySettings: (next) => { current = JSON.parse(JSON.stringify(next)); },
    modelQuotaService: {
      resolve: async () => ({ models: options.models || [{ id: 'hy4flash-free', remainPercent: 100, resetAt: 0, freeId: '', creditRate: 0 }] }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(daemon.slice(start, end), ctx);
  ctx.sendQuotaAnchorPing = async (modelId) => {
    calls.push(modelId);
    if (options.sendError) throw new Error(options.sendError);
    return { model: modelId };
  };
  return { ctx, calls, logs, getSettings: () => current };
}

test('auto-send triggers once in the due window and records the day/model', async () => {
  const dueAt = new Date(2027, 0, 1, 8, 2, 0).getTime();
  const fx = fixture({ wbs: { quotaAnchor: { enabled: true, time: '08:00' } } });
  await fx.ctx.runQuotaAnchorAutoSend(dueAt);
  assert.deepEqual(fx.calls, ['hy4flash-free']);
  const saved = fx.getSettings().wbs.quotaAnchor;
  assert.equal(saved.lastAutoSentDay, '2027-01-01');
  assert.equal(saved.lastAutoSentModel, 'hy4flash-free');
  assert.equal(saved.lastError, '');
  const snap = fx.ctx.quotaAnchorSnapshot(dueAt);
  assert.equal(snap.autoSentDay, '2027-01-01');
  assert.equal(snap.autoSentModel, 'hy4flash-free');
  assert.equal(snap.due, true);
  // 同一天再次检查不会重复发送
  await fx.ctx.runQuotaAnchorAutoSend(dueAt + 30 * 1000);
  assert.deepEqual(fx.calls, ['hy4flash-free']);
});

test('auto-send skips when disabled, outside due window, or no free model has recovered', async () => {
  const dueAt = new Date(2027, 0, 1, 8, 2, 0).getTime();
  const disabled = fixture({ wbs: { quotaAnchor: { enabled: false, time: '08:00' } } });
  await disabled.ctx.runQuotaAnchorAutoSend(dueAt);
  assert.deepEqual(disabled.calls, []);
  const outside = fixture({ wbs: { quotaAnchor: { enabled: true, time: '08:00' } } });
  await outside.ctx.runQuotaAnchorAutoSend(new Date(2027, 0, 1, 8, 10, 0).getTime());
  assert.deepEqual(outside.calls, []);
  const none = fixture(
    { wbs: { quotaAnchor: { enabled: true, time: '08:00' } } },
    { models: [{ id: 'deepseek-v4.1-flash', remainPercent: 0, resetAt: dueAt + 3600000, freeId: 'deepseek-v4.1-flash', creditRate: 0 }] },
  );
  await none.ctx.runQuotaAnchorAutoSend(dueAt);
  assert.deepEqual(none.calls, []);
  assert.ok(none.logs.some((line) => line.includes('没有已恢复满额的免费模型')));
});

test('auto-send records the error and can retry within the due window', async () => {
  const dueAt = new Date(2027, 0, 1, 8, 2, 0).getTime();
  const fx = fixture(
    { wbs: { quotaAnchor: { enabled: true, time: '08:00' } } },
    { sendError: '当前会话正在生成回复，稍后重试' },
  );
  await fx.ctx.runQuotaAnchorAutoSend(dueAt);
  assert.equal(fx.calls.length, 1);
  assert.match(fx.getSettings().wbs.quotaAnchor.lastError, /正在生成回复/);
  assert.equal(fx.ctx.quotaAnchorSnapshot(dueAt).autoSentDay, '');
  // 下一次重试成功
  fx.ctx.sendQuotaAnchorPing = async (modelId) => { fx.calls.push(modelId); return { model: modelId }; };
  await fx.ctx.runQuotaAnchorAutoSend(dueAt + 30 * 1000);
  const saved = fx.getSettings().wbs.quotaAnchor;
  assert.equal(saved.lastAutoSentDay, '2027-01-01');
  assert.equal(saved.lastError, '');
});
