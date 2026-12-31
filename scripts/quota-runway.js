'use strict';

/**
 * Quota & credit burn-rate runway forecaster for WorkDaddy (#8).
 * Pure Node/JS helper — no external dependencies, no network calls.
 *
 * All forecasts are linear estimates based on observed spend rate and are
 * explicitly flagged as `estimated: true` so the UI never presents them as guarantees.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MIN_ELAPSED_HOURS = 0.25; // Avoid noisy division right after midnight / reset.

function formatDurationCompact(hours) {
  if (!Number.isFinite(hours) || hours < 0) return '—';
  if (hours < 1) return Math.max(1, Math.round(hours * 60)) + ' 分钟';
  if (hours < 48) {
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return m >= 5 ? `${h}h${m}m` : `${h} 小时`;
  }
  const days = Math.round((hours / 24) * 10) / 10;
  return `${days} 天`;
}

function localElapsedHoursToday(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.max(MIN_ELAPSED_HOURS, (nowMs - start) / HOUR_MS);
}

/**
 * Forecast account credit runway based on remaining credits and today's burn rate
 * (optionally blended with 7-day average daily credits when available).
 */
function forecastCreditRunway({
  credits = null,
  unlimited = false,
  todayCredits = null,
  avgDailyCredits = null,
  nowMs = Date.now(),
} = {}) {
  if (unlimited) {
    return { status: 'unlimited', label: '不限量', runwayHours: null, burnPerHour: 0, burnPerDay: 0, estimated: false };
  }
  const rem = Number(credits);
  if (!Number.isFinite(rem) || rem < 0) {
    return { status: 'unknown', label: '余额未知', runwayHours: null, burnPerHour: 0, burnPerDay: 0, estimated: true };
  }
  if (rem === 0) {
    return { status: 'exhausted', label: '已耗尽', runwayHours: 0, burnPerHour: 0, burnPerDay: 0, estimated: true };
  }

  const elapsedH = localElapsedHoursToday(nowMs);
  const todayUsed = Number(todayCredits);
  const avgDaily = Number(avgDailyCredits);

  let burnPerHour = 0;
  let source = 'none';
  if (Number.isFinite(todayUsed) && todayUsed > 0 && elapsedH >= 0.5) {
    const todayHourly = todayUsed / elapsedH;
    if (Number.isFinite(avgDaily) && avgDaily > 0) {
      // Blend 60% today's pace + 40% recent daily average for stability.
      burnPerHour = 0.6 * todayHourly + 0.4 * (avgDaily / 24);
      source = 'blended';
    } else {
      burnPerHour = todayHourly;
      source = 'today';
    }
  } else if (Number.isFinite(avgDaily) && avgDaily > 0) {
    burnPerHour = avgDaily / 24;
    source = 'avg';
  }

  if (burnPerHour <= 0) {
    return { status: 'idle', label: '暂无消耗速率', runwayHours: null, burnPerHour: 0, burnPerDay: 0, source, estimated: true };
  }

  const runwayHours = rem / burnPerHour;
  const burnPerDay = Math.round(burnPerHour * 24 * 100) / 100;
  const status = runwayHours < 6 ? 'crit' : (runwayHours < 24 ? 'warn' : 'ok');
  return {
    status,
    label: `约可撑 ${formatDurationCompact(runwayHours)}`,
    runwayHours: Math.round(runwayHours * 10) / 10,
    burnPerHour: Math.round(burnPerHour * 100) / 100,
    burnPerDay,
    source,
    estimated: true,
  };
}

/**
 * Forecast a single free/rate-limited model quota against its 24h reset time.
 */
function forecastModelQuotaRunway(model, nowMs = Date.now()) {
  if (!model || typeof model !== 'object') return null;
  const remainPct = Number(model.remainPercent);
  const resetAt = Number(model.resetAt) || 0;
  if (!Number.isFinite(remainPct)) return null;

  const id = String(model.id || model.freeId || model.name || '');
  const name = String(model.name || id || '模型');
  const clampedRemain = Math.max(0, Math.min(100, remainPct));
  const usedPct = 100 - clampedRemain;
  const hoursToReset = resetAt > nowMs ? (resetAt - nowMs) / HOUR_MS : null;

  if (clampedRemain <= 0) {
    return {
      id,
      name,
      remainPercent: 0,
      status: 'exhausted',
      canReachReset: false,
      runwayHours: 0,
      hoursToReset: hoursToReset == null ? null : Math.round(hoursToReset * 10) / 10,
      label: hoursToReset != null ? `已用尽 · ${formatDurationCompact(hoursToReset)}后重置` : '已用尽',
      estimated: true,
    };
  }

  let elapsedH = hoursToReset != null && hoursToReset <= 24
    ? Math.max(MIN_ELAPSED_HOURS, 24 - hoursToReset)
    : localElapsedHoursToday(nowMs);
  if (usedPct <= 0) {
    return {
      id,
      name,
      remainPercent: clampedRemain,
      status: 'ok',
      canReachReset: true,
      runwayHours: null,
      hoursToReset: hoursToReset == null ? null : Math.round(hoursToReset * 10) / 10,
      label: hoursToReset != null ? `未消耗 · ${formatDurationCompact(hoursToReset)}后重置` : '未消耗',
      estimated: true,
    };
  }

  const pctPerHour = usedPct / elapsedH;
  const runwayHours = clampedRemain / pctPerHour;
  const canReachReset = hoursToReset != null ? runwayHours >= hoursToReset : null;
  const status = canReachReset === false
    ? (runwayHours < 2 ? 'crit' : 'warn')
    : (clampedRemain <= 15 ? 'warn' : 'ok');

  let label;
  if (canReachReset === true) {
    label = `预计可撑到重置（${formatDurationCompact(hoursToReset)}）`;
  } else if (canReachReset === false) {
    label = `约 ${formatDurationCompact(runwayHours)}后用完（早于重置）`;
  } else {
    label = `按当前速度约可撑 ${formatDurationCompact(runwayHours)}`;
  }

  return {
    id,
    name,
    remainPercent: Math.round(clampedRemain * 10) / 10,
    pctPerHour: Math.round(pctPerHour * 100) / 100,
    status,
    canReachReset,
    runwayHours: Math.round(runwayHours * 10) / 10,
    hoursToReset: hoursToReset == null ? null : Math.round(hoursToReset * 10) / 10,
    label,
    estimated: true,
  };
}

function summarizeRunway(quotaPayload, options = {}) {
  const nowMs = options.nowMs || Date.now();
  const acct = (quotaPayload && quotaPayload.account) || {};
  const models = Array.isArray(quotaPayload && quotaPayload.models) ? quotaPayload.models : [];
  const credit = forecastCreditRunway({
    credits: acct.credits,
    unlimited: acct.unlimited === true,
    todayCredits: acct.todayCredits,
    avgDailyCredits: options.avgDailyCredits,
    nowMs,
  });
  const modelForecasts = models
    .filter((m) => m && typeof m.remainPercent === 'number' && (m.freeId || m.creditRate === 0))
    .map((m) => forecastModelQuotaRunway(m, nowMs))
    .filter(Boolean)
    .sort((a, b) => a.remainPercent - b.remainPercent);
  return { credit, models: modelForecasts, generatedAt: nowMs, estimated: true };
}

module.exports = {
  DAY_MS,
  HOUR_MS,
  formatDurationCompact,
  forecastCreditRunway,
  forecastModelQuotaRunway,
  summarizeRunway,
};
