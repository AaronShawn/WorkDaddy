'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { forecastCreditRunway, forecastModelQuotaRunway, summarizeRunway } = require('../scripts/quota-runway.js');

test('quota-runway forecasts credits and free models cleanly', () => {
  const now = new Date('2026-12-30T12:00:00+08:00').getTime();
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
