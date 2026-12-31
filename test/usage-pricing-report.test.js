'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const pricing = require('../scripts/usage-pricing');
const report = require('../scripts/usage-share-report');

function richData(overrides = {}) {
  return {
    allTime: 18_560_000_000,
    today: 12_000_000,
    month: 640_000_000,
    year: 9_800_000_000,
    activeDays: 143,
    coverageStart: '2025-09-01',
    coverageEnd: '2026-12-30',
    uniqueCalls: 12345,
    duplicateRefs: 17,
    accountLabel: 'junchao@example.com',
    models: [
      { model: 'deepseek-v4.1-flash', input: 8_000_000_000, output: 1_000_000_000, cacheRead: 4_000_000_000, cacheWrite: 0, calls: 6000 },
      { model: 'claude-sonnet-4-6', input: 5_000_000_000, output: 800_000_000, cacheRead: 1_500_000_000, cacheWrite: 0, calls: 2000 },
      { model: 'glm-4.6', input: 2_000_000_000, output: 300_000_000, cacheRead: 500_000_000, cacheWrite: 0, calls: 1000 },
      { model: 'kimi-k2.5', input: 1_000_000_000, output: 200_000_000, cacheRead: 300_000_000, cacheWrite: 0, calls: 800 },
      { model: 'qwen3-coder', input: 500_000_000, output: 100_000_000, cacheRead: 100_000_000, cacheWrite: 0, calls: 400 },
      { model: 'gemini-2.5-pro', input: 300_000_000, output: 50_000_000, cacheRead: 50_000_000, cacheWrite: 0, calls: 200 },
      { model: 'gpt-5.2', input: 200_000_000, output: 40_000_000, cacheRead: 20_000_000, cacheWrite: 0, calls: 100 },
      { model: 'minimax-m2.5', input: 100_000_000, output: 20_000_000, cacheRead: 10_000_000, cacheWrite: 0, calls: 50 },
    ],
    subagentTokens: 150_000_000,
    subagentCalls: 620,
    activityDays: [
      { day: '2026-12-29', total: 5_000_000 },
      { day: '2026-12-30', total: 12_000_000 },
      { day: '2026-12-15', total: 2_000_000 },
    ],
    cost: {
      totalUsd: 123.45,
      totalCny: 882.67,
      savedByCacheUsd: 45.67,
      savedByCacheCny: 326.54,
    },
    ...overrides,
  };
}

test('usage-pricing: exports and frozen reference rates', () => {
  assert.equal(pricing.DEFAULT_USD_TO_CNY, 7.15);
  assert.ok(Object.isFrozen(pricing.BUILTIN_RATES));
  assert.ok(Object.isFrozen(pricing.BUILTIN_RATES['deepseek-v4.1-flash']));
  const free = pricing.resolveModelRate('hy4-flash-free');
  assert.equal(free.matchedKey, 'hy4-flash-free');
  assert.equal(free.isFree, true);
  assert.equal(free.input, 0);
  assert.equal(free.output, 0);
  assert.equal(free.cacheRead, 0);
  assert.equal(free.cacheWrite, 0);
  assert.equal(free.estimated, true);
});

test('usage-pricing: WorkBuddy input includes cacheRead (no double counting)', () => {
  const result = pricing.estimateCallCost({
    model: 'claude-sonnet-4-6',
    input: 1_000_000,
    cacheRead: 400_000,
    cacheWrite: 0,
    output: 100_000,
  });
  assert.equal(result.matched, true);
  assert.equal(result.matchedKey, 'claude-sonnet-4-6');
  assert.equal(result.estimated, true);
  // uncached 600K * $3 + cacheRead 400K * $0.30 + output 100K * $15 = $3.42
  assert.ok(Math.abs(result.costUsd - 3.42) < 1e-9);
  assert.ok(Math.abs(result.costCny - 3.42 * 7.15) < 1e-9);
  // Saved by cache: 400K * ($3 - $0.30) = $1.08
  assert.ok(Math.abs(result.savedByCacheUsd - 1.08) < 1e-9);
  assert.ok(Math.abs(result.savedByCacheCny - 1.08 * 7.15) < 1e-9);
});

test('usage-pricing: cacheRead > input is clamped defensively', () => {
  const result = pricing.estimateCallCost({
    model: 'deepseek-v4-flash',
    input: 100_000,
    cacheRead: 500_000,
    cacheWrite: 0,
    output: 0,
  });
  assert.equal(result.matched, true);
  assert.ok(Number.isFinite(result.costUsd));
  assert.ok(result.costUsd >= 0);
  // Effective cacheRead = 100K, uncached = 0 -> 100K * 0.003 / 1e6 = 0.0003
  assert.ok(Math.abs(result.costUsd - 0.0003) < 1e-12);
  assert.ok(Math.abs(result.savedByCacheUsd - 100_000 * (0.15 - 0.003) / 1e6) < 1e-12);
  assert.ok(Math.abs(result.savedByCacheCny - result.savedByCacheUsd * 7.15) < 1e-12);
});

test('usage-pricing: DeepSeek peak vs off-peak UTC windows', () => {
  const call = {
    model: 'deepseek-v4.1-flash',
    input: 1_000_000,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
  };
  const base = pricing.estimateCallCost(call);
  assert.ok(Math.abs(base.costUsd - 0.15) < 1e-12);

  // Monday 2026-01-05 02:30 UTC -> peak window 01:00-04:00 -> 2x
  const peak = pricing.estimateCallCost({ ...call, timestamp: '2026-01-05T02:30:00Z' });
  assert.ok(Math.abs(peak.costUsd - 0.30) < 1e-12);
  assert.ok(Math.abs(peak.costCny - 0.30 * 7.15) < 1e-12);

  // Monday 05:00 UTC -> between windows -> off-peak
  const offPeak = pricing.estimateCallCost({ ...call, timestamp: '2026-01-05T05:00:00Z' });
  assert.ok(Math.abs(offPeak.costUsd - 0.15) < 1e-12);

  // Monday 04:00 UTC -> end of first window is exclusive -> off-peak
  const boundary = pricing.estimateCallCost({ ...call, timestamp: Date.parse('2026-01-05T04:00:00Z') });
  assert.ok(Math.abs(boundary.costUsd - 0.15) < 1e-12);

  // Saturday 02:00 UTC -> weekend -> off-peak
  const weekend = pricing.estimateCallCost({ ...call, timestamp: '2026-01-03T02:00:00Z' });
  assert.ok(Math.abs(weekend.costUsd - 0.15) < 1e-12);

  // 08:00 UTC Monday -> second window 06:00-10:00 -> 2x
  const peak2 = pricing.estimateCallCost({ ...call, timestamp: '2026-01-05T08:00:00Z' });
  assert.ok(Math.abs(peak2.costUsd - 0.30) < 1e-12);
});

test('usage-pricing: long-context multiplier and suffix resolution', () => {
  const short = pricing.estimateCallCost({
    model: 'gemini-2.5-pro',
    input: 100_000,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  });
  const long = pricing.estimateCallCost({
    model: 'gemini-2.5-pro',
    input: 250_000,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  });
  assert.ok(Math.abs(short.costUsd - 0.125) < 1e-12);
  assert.ok(Math.abs(long.costUsd - 0.625) < 1e-12);

  const dated = pricing.resolveModelRate('Anthropic/Claude-Opus-4-6-20260101');
  assert.equal(dated.matchedKey, 'claude-opus-4-6');
  assert.equal(dated.input, 5);
  assert.equal(dated.output, 25);
  assert.equal(dated.cacheWrite, 6.25);

  const suffix = pricing.resolveModelRate('kimi-k2.5-20260101');
  assert.equal(suffix.matchedKey, 'kimi-k2.5');
  assert.equal(suffix.output, 2.5);

  const suburban = pricing.resolveModelRate('deepseek-v4.1-flash-thinking');
  assert.equal(suburban.matchedKey, 'deepseek-v4.1-flash');
});

test('usage-pricing: hy4-flash-free is zero cost, custom rates work', () => {
  const free = pricing.estimateCallCost({
    model: 'hy4-flash-free',
    input: 1_000_000,
    cacheRead: 500_000,
    cacheWrite: 100_000,
    output: 1_000_000,
  });
  assert.equal(free.matched, true);
  assert.equal(free.costUsd, 0);
  assert.equal(free.costCny, 0);
  assert.equal(free.savedByCacheUsd, 0);
  assert.equal(free.savedByCacheCny, 0);

  const custom = pricing.estimateCallCost({
    model: 'my-local-model',
    input: 1_000_000,
    output: 1_000_000,
  }, {
    usdToCny: 7,
    customRates: {
      'my-local-model': { input: 1, cacheRead: 0.1, cacheWrite: 1, output: 2 },
    },
  });
  assert.equal(custom.matched, true);
  assert.equal(custom.matchedKey, 'my-local-model');
  assert.ok(Math.abs(custom.costUsd - 3) < 1e-12);
  assert.ok(Math.abs(custom.costCny - 21) < 1e-12);
});

test('usage-pricing: estimateBucketCost supports uncachedInput and no timestamp', () => {
  const explicit = pricing.estimateBucketCost({
    model: 'claude-sonnet-4-6',
    uncachedInput: 500_000,
    cacheRead: 500_000,
    output: 0,
    cacheWrite: 0,
  });
  assert.equal(explicit.matched, true);
  assert.ok(Math.abs(explicit.costUsd - 1.65) < 1e-12);

  const derived = pricing.estimateBucketCost({
    model: 'claude-sonnet-4-6',
    input: 1_000_000,
    cacheRead: 500_000,
    output: 0,
    cacheWrite: 0,
  });
  assert.ok(Math.abs(derived.costUsd - 1.65) < 1e-12);

  // Aggregate buckets never apply peak pricing.
  const peakBucket = pricing.estimateBucketCost({
    model: 'deepseek-v4-flash',
    input: 1_000_000,
    cacheRead: 0,
    output: 0,
    timestamp: '2026-01-05T02:30:00Z',
  });
  assert.ok(Math.abs(peakBucket.costUsd - 0.15) < 1e-12);
});

test('usage-pricing: estimateBreakdownCost coverage and unpriced models', () => {
  const breakdown = pricing.estimateBreakdownCost([
    { model: 'deepseek-v4-flash', input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, calls: 2 },
    { model: 'unknown-model-xyz', input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, calls: 1 },
  ]);
  assert.equal(breakdown.estimated, true);
  assert.equal(breakdown.totalTokens, 2_000_000);
  assert.equal(breakdown.pricedTokens, 1_000_000);
  assert.equal(breakdown.coveragePct, 50);
  assert.ok(Math.abs(breakdown.totalUsd - 0.15) < 1e-12);
  assert.ok(Math.abs(breakdown.totalCny - 0.15 * 7.15) < 1e-12);
  assert.equal(breakdown.byModel.length, 2);
  assert.equal(breakdown.byModel[0].matched, true);
  assert.equal(breakdown.byModel[1].matched, false);
  assert.deepEqual(breakdown.unpricedModels, ['unknown-model-xyz']);
  assert.equal(breakdown.usdToCny, 7.15);

  const custom = pricing.estimateBreakdownCost([
    { model: 'deepseek-v4-flash', input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 },
  ], { usdToCny: 7 });
  assert.equal(custom.totalCny, 1.05);
});

test('usage-pricing: computeSubscriptionRoi', () => {
  const roi = pricing.computeSubscriptionRoi({
    totalCostCny: 1000,
    days: 10,
    monthlyPriceCny: 100,
  });
  assert.equal(roi.dailyAvgCny, 100);
  assert.equal(roi.monthlyEquivalentCny, 3000);
  assert.equal(roi.roiRatio, 30);
  assert.equal(roi.paybackPct, 3000);
  assert.equal(roi.monthlyPriceCny, 100);
  assert.equal(roi.hasPlan, true);

  const noPlan = pricing.computeSubscriptionRoi({
    totalCostCny: 500,
    days: 0,
    monthlyPriceCny: 0,
  });
  assert.equal(noPlan.dailyAvgCny, 0);
  assert.equal(noPlan.monthlyEquivalentCny, 0);
  assert.equal(noPlan.roiRatio, 0);
  assert.equal(noPlan.paybackPct, 0);
  assert.equal(noPlan.hasPlan, false);
  assert.equal(Number.isFinite(noPlan.monthlyEquivalentCny), true);
});

test('usage-pricing: formatMoney and no NaN on empty/bad inputs', () => {
  assert.equal(pricing.formatMoney(12.34, 'USD'), '$12.34');
  assert.equal(pricing.formatMoney(88.2, 'CNY'), '¥88.20');
  assert.equal(pricing.formatMoney(0, 'USD'), '$0.00');
  assert.equal(pricing.formatMoney(Number.NaN, 'CNY'), '¥0.00');
  assert.equal(pricing.formatMoney(-5, 'USD'), '-$5.00');

  const nullCall = pricing.estimateCallCost(null);
  assert.deepEqual(nullCall, {
    costUsd: 0,
    costCny: 0,
    savedByCacheUsd: 0,
    savedByCacheCny: 0,
    matched: false,
    matchedKey: null,
    estimated: true,
  });

  const bad = pricing.estimateCallCost({
    model: 'deepseek-v4-flash',
    input: -100,
    output: 'oops',
    cacheRead: Number.NaN,
    cacheWrite: null,
  });
  assert.equal(bad.costUsd, 0);
  assert.equal(bad.costCny, 0);
  assert.equal(bad.savedByCacheUsd, 0);
  assert.equal(Number.isFinite(bad.costCny), true);
  assert.ok(bad.costUsd >= 0);

  const emptyBucket = pricing.estimateBucketCost({});
  assert.equal(emptyBucket.costUsd, 0);
  assert.equal(emptyBucket.matched, false);

  const emptyBreakdown = pricing.estimateBreakdownCost(null);
  assert.deepEqual(emptyBreakdown.byModel, []);
  assert.deepEqual(emptyBreakdown.unpricedModels, []);
  assert.equal(emptyBreakdown.coveragePct, 0);
  assert.equal(emptyBreakdown.totalUsd, 0);
  assert.equal(emptyBreakdown.totalTokens, 0);

  assert.equal(pricing.resolveModelRate(''), null);
  assert.equal(pricing.resolveModelRate('no-such-model-zzz'), null);
});

test('usage-report: computeMilestones thresholds for rich data', () => {
  const milestones = report.computeMilestones(richData());
  assert.equal(milestones.length, 8);
  const byId = Object.fromEntries(milestones.map((m) => [m.id, m]));
  assert.equal(byId['first-step'].unlocked, true);
  assert.equal(byId['rising-builder'].unlocked, true);
  assert.equal(byId['billion-club'].unlocked, true);
  assert.equal(byId['ten-billion-titan'].unlocked, true);
  assert.equal(byId['streak-keeper'].unlocked, true);
  assert.equal(byId['multi-model-explorer'].unlocked, true);
  assert.equal(byId['subagent-commander'].unlocked, true);
  assert.equal(byId['cache-master'].unlocked, false);
  for (const milestone of milestones) {
    assert.ok(['bronze', 'silver', 'gold', 'diamond', 'mythic'].includes(milestone.tier));
    assert.ok(milestone.progressPct >= 0 && milestone.progressPct <= 100);
    assert.equal(typeof milestone.metricText, 'string');
    assert.ok(milestone.metricText.length > 0);
  }
  assert.match(byId['ten-billion-titan'].metricText, /18\.56B/);
  assert.equal(byId['ten-billion-titan'].progressPct, 100);

  const cacheMaster = report.computeMilestones({
    allTime: 1000,
    models: [{ model: 'x', input: 1000, cacheRead: 950, output: 0 }],
  }).find((m) => m.id === 'cache-master');
  assert.equal(cacheMaster.unlocked, true);

  const empty = report.computeMilestones({});
  assert.equal(empty.length, 8);
  assert.equal(empty.every((m) => m.unlocked === false), true);
  assert.equal(empty.every((m) => m.progressPct === 0), true);
});

test('usage-report: Markdown report contains numbers and redacts account', () => {
  const md = report.renderUsageReportMarkdown(richData(), { redactAccount: true });
  assert.match(md, /# WorkDaddy 用量报告/);
  assert.ok(md.includes('18.56B'));
  assert.ok(md.includes('18,560,000,000'));
  assert.ok(md.includes('143'));
  assert.ok(md.includes('deepseek-v4.1-flash'));
  assert.ok(md.includes('$123.45'));
  assert.ok(md.includes('¥882.67'));
  assert.ok(md.includes('$45.67'));
  assert.ok(md.includes('¥326.54'));
  assert.ok(md.includes('已脱敏账号'));
  assert.equal(md.includes('junchao@example.com'), false);
  assert.ok(md.includes('本报告完全在本地生成，未包含对话内容'));
  assert.ok(md.includes('https://github.com/Ghost64847/WorkDaddy'));
  assert.ok(md.includes('已解锁 7 / 8'));

  const noCost = report.renderUsageReportMarkdown(richData(), { includeCost: false });
  assert.equal(noCost.includes('$123.45'), false);
  assert.equal(noCost.includes('估算 API 价值'), false);

  const customTitle = report.renderUsageReportMarkdown(richData(), {
    title: 'My <Report>',
    brandFooter: false,
  });
  assert.ok(customTitle.includes('# My &lt;Report&gt;'));
  assert.equal(customTitle.includes('https://github.com/Ghost64847/WorkDaddy'), false);
});

test('usage-report: HTML report is self-contained and renders rich data', () => {
  const html = report.renderUsageReportHtml(richData(), {
    title: 'My Report',
    theme: 'light',
  });
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('class="theme-light"'));
  assert.ok(html.includes('18.56B'));
  assert.ok(html.includes('18,560,000,000'));
  assert.ok(html.includes('143'));
  assert.ok(html.includes('deepseek-v4.1-flash'));
  assert.ok(html.includes('WorkDaddy'));
  assert.ok(html.includes('https://github.com/Ghost64847/WorkDaddy'));
  assert.ok(html.includes('本报告完全在本地生成，未包含对话内容'));
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes('heatmap'));
  assert.ok(html.includes('heat-cell'));
  assert.ok(html.includes('<svg'));
  assert.ok(html.includes('$123.45'));
  assert.ok(html.includes('¥882.67'));
  assert.ok(html.includes('已解锁 7 / 8'));

  // Self-contained: no external scripts/styles/images/fonts, no plain http.
  assert.equal(/<script\b/i.test(html), false);
  assert.equal(/<link\b/i.test(html), false);
  assert.equal(/<img\b/i.test(html), false);
  assert.equal(/@import/i.test(html), false);
  assert.equal(/src\s*=/i.test(html), false);
  assert.equal(/http:\/\//i.test(html), false);
  assert.equal(/url\s*\(/i.test(html), false);

  const eyeCare = report.renderUsageReportHtml(richData(), {
    theme: 'eye-care',
    redactAccount: true,
  });
  assert.ok(eyeCare.includes('class="theme-eye-care"'));
  assert.equal(eyeCare.includes('junchao@example.com'), false);
  assert.ok(eyeCare.includes('已脱敏账号'));

  const noCost = report.renderUsageReportHtml(richData(), { includeCost: false });
  assert.equal(noCost.includes('$123.45'), false);
  assert.equal(noCost.includes('参考 API 价值'), false);
  assert.equal(noCost.includes('参考估值'), false);
});

test('usage-report: HTML and Markdown escape XSS payloads', () => {
  const evil = richData({
    accountLabel: '<img src=x onerror=alert(1)>',
    models: [
      {
        model: '<script>alert("xss")</script>',
        input: 1_000_000,
        output: 500_000,
        cacheRead: 200_000,
        cacheWrite: 0,
        calls: 1,
      },
    ],
  });
  const html = report.renderUsageReportHtml(evil, {
    title: '<script>alert("title")</script>',
    redactAccount: false,
  });
  assert.equal(html.includes('<script>alert("xss")</script>'), false);
  assert.equal(html.includes('<img src=x onerror=alert(1)>'), false);
  assert.equal(html.includes('<script>alert("title")</script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&lt;script&gt;alert(&quot;title&quot;)&lt;/script&gt;'));

  const md = report.renderUsageReportMarkdown(evil, {
    title: '<script>alert("md")</script>',
    redactAccount: false,
  });
  assert.equal(md.includes('<script>alert("md")</script>'), false);
  assert.equal(md.includes('<script>alert("xss")</script>'), false);
  assert.equal(md.includes('<img src=x onerror=alert(1)>'), false);
  assert.ok(md.includes('&lt;script&gt;'));
});

test('usage-report: empty data renders cleanly with no NaN/undefined', () => {
  const emptyMd = report.renderUsageReportMarkdown({});
  const emptyHtml = report.renderUsageReportHtml(null);
  assert.equal(/NaN|undefined|Infinity/.test(emptyMd), false);
  assert.equal(/NaN|undefined|Infinity/.test(emptyHtml), false);
  assert.ok(emptyHtml.startsWith('<!DOCTYPE html>'));
  assert.ok(emptyHtml.includes('class="theme-obsidian"'));
  assert.ok(emptyHtml.includes('$0.00'));
  assert.ok(emptyHtml.includes('¥0.00'));
  assert.ok(emptyMd.includes('暂无模型调用数据'));

  const noHeat = report.renderUsageReportHtml({});
  assert.equal(noHeat.includes('<svg class="heatmap"'), false);
  assert.equal(noHeat.includes('最近 52 周'), false);

  const reportWithMinimal = report.renderUsageReportMarkdown({
    allTime: 123456,
    models: [{ model: 'deepseek-v4-flash', input: 1000, cacheRead: 900, output: 100 }],
  });
  assert.ok(reportWithMinimal.includes('deepseek-v4-flash'));
  assert.ok(reportWithMinimal.includes('1,100'));
  assert.ok(reportWithMinimal.includes('90.0%'));
});
