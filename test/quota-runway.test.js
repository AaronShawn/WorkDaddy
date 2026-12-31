'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { forecastCreditRunway, forecastModelQuotaRunway, summarizeRunway } = require('../scripts/quota-runway.js');

test('quota-runway forecasts credits and free models cleanly', () => {
  // 用本地时间构造中午 12 点，保证 localElapsedHoursToday 在任何 TZ（含 CI 的 UTC）下都是 12 小时
  const now = new Date(2026, 11, 30, 12, 0, 0).getTime();
  const c1 = forecastCreditRunway({ credits: 120, todayCredits: 60, nowMs: now });
  assert.equal(c1.status, 'ok');
  assert.equal(c1.runwayHours, 24);
  assert.equal(c1.estimated, true);

  assert.equal(forecastCreditRunway({ unlimited: true }).status, 'unlimited');
  assert.equal(forecastCreditRunway({ credits: 0, todayCredits: 10 }).status, 'exhausted');

  const mWarn = forecastModelQuotaRunway({ id: 'hy4', name: 'HY4', remainPercent: 20, resetAt: now + 12 * 3600000 }, now);
  assert.equal(mWarn.canReachReset, false);
  assert.equal(mWarn.status, 'warn');

  const mOk = forecastModelQuotaRunway({ id: 'ds', name: 'DS', remainPercent: 80, resetAt: now + 6 * 3600000 }, now);
  assert.equal(mOk.canReachReset, true);
  assert.equal(mOk.status, 'ok');

  const sum = summarizeRunway({
    account: { credits: 50, todayCredits: 100 },
    models: [{ id: 'hy4', name: 'HY4', freeId: 'hy4', remainPercent: 10, resetAt: now + 8 * 3600000 }],
  }, { nowMs: now });
  assert.equal(sum.models.length, 1);
  assert.equal(sum.credit.status, 'warn');
});
