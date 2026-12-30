'use strict';

/**
 * Offline reference pricing for WorkDaddy usage reports.
 *
 * All rates are public-list-price reference estimates in USD per 1M tokens.
 * They are NOT billing data and may change over time.
 *
 * Token accounting follows WorkBuddy / OpenAI semantics:
 *   - `input` already INCLUDES `cacheRead`.
 *   - uncachedInput = max(0, input - min(cacheRead, input)).
 */

const DEFAULT_USD_TO_CNY = 7.15;

const DEEPSEEK_PEAK = Object.freeze({
  windows: Object.freeze([
    Object.freeze({ start: 1, end: 4 }),
    Object.freeze({ start: 6, end: 10 }),
  ]),
  weekdaysOnly: true,
  factor: 2,
});

function makeRate(input, cacheRead, cacheWrite, output, extra = {}) {
  return Object.freeze({
    input,
    cacheRead,
    cacheWrite,
    output,
    ...extra,
  });
}

function makeLongContext(threshold, factor) {
  return Object.freeze({ threshold, factor });
}

const BUILTIN_RATES = Object.freeze({
  'deepseek-v4.1-flash': makeRate(0.15, 0.003, 0.15, 0.60, { peak: DEEPSEEK_PEAK }),
  'deepseek-v4-flash': makeRate(0.15, 0.003, 0.15, 0.60, { peak: DEEPSEEK_PEAK }),
  'deepseek-flash': makeRate(0.15, 0.003, 0.15, 0.60, { peak: DEEPSEEK_PEAK }),
  'deepseek-v4-pro': makeRate(0.66, 0.022, 0.66, 1.98, { peak: DEEPSEEK_PEAK }),
  'deepseek-r1': makeRate(0.55, 0.14, 0.55, 2.19),
  'deepseek-reasoner': makeRate(0.55, 0.14, 0.55, 2.19),
  'deepseek-v3.2': makeRate(0.27, 0.07, 0.27, 1.10),
  'deepseek-v3': makeRate(0.27, 0.07, 0.27, 1.10),
  'deepseek-chat': makeRate(0.27, 0.07, 0.27, 1.10),

  'hy4-preview': makeRate(0.14, 0.014, 0.14, 0.56),
  'hy4': makeRate(0.14, 0.014, 0.14, 0.56),
  'hy4-flash-free': makeRate(0, 0, 0, 0, { isFree: true }),
  'hy3': makeRate(0.20, 0.02, 0.20, 0.80),

  'minimax-m4': makeRate(0.30, 0.03, 0.30, 1.20),
  'minimax-m2.5': makeRate(0.30, 0.03, 0.30, 1.20),
  'minimax-m2': makeRate(0.30, 0.03, 0.30, 1.20),

  'kimi-k3.2-flash': makeRate(0.15, 0.03, 0.15, 0.60),
  'kimi-k2': makeRate(0.60, 0.15, 0.60, 2.50),
  'kimi-k2.5': makeRate(0.60, 0.15, 0.60, 2.50),

  'glm-4.5': makeRate(0.60, 0.11, 0.60, 2.20),
  'glm-4.6': makeRate(0.60, 0.11, 0.60, 2.20),
  'glm-4.7': makeRate(0.60, 0.11, 0.60, 2.20),
  'glm-5': makeRate(0.60, 0.11, 0.60, 2.20),

  'qwen3-coder': makeRate(0.30, 0.06, 0.30, 1.20),
  'qwen3': makeRate(0.30, 0.06, 0.30, 1.20),

  'claude-opus-4-6': makeRate(5, 0.5, 6.25, 25),
  'claude-opus-4-5': makeRate(5, 0.5, 6.25, 25),
  'claude-opus-5': makeRate(5, 0.5, 6.25, 25),
  'claude-opus-5-5': makeRate(4, 0.2, 5, 20),
  'claude-sonnet-4-6': makeRate(3, 0.3, 3.75, 15),
  'claude-sonnet-5': makeRate(3, 0.3, 3.75, 15),
  'claude-sonnet-5-5': makeRate(2, 0.1, 2.5, 10),
  'claude-haiku-4-5': makeRate(1, 0.1, 1.25, 5),

  'gpt-5': makeRate(1.25, 0.125, 1.25, 10),
  'gpt-5.1': makeRate(1.25, 0.125, 1.25, 10),
  'gpt-5.2': makeRate(1.75, 0.175, 1.75, 14),
  'gpt-5.4': makeRate(2.5, 0.25, 2.5, 15),
  'gpt-5.5': makeRate(2.5, 0.25, 2.5, 15),
  'gpt-6-sol': makeRate(3, 0.3, 3, 20),
  'gpt-6.3-astra': makeRate(3.5, 0.35, 3.5, 25),
  'o3': makeRate(2, 0.5, 2, 8),
  'o4-mini': makeRate(1.1, 0.275, 1.1, 4.4),

  'gemini-2.5-pro': makeRate(1.25, 0.31, 1.25, 10, { longContext: makeLongContext(200000, 2) }),
  'gemini-2.5-flash': makeRate(0.30, 0.075, 0.30, 2.50),
  'gemini-3-pro': makeRate(2, 0.2, 2, 12, { longContext: makeLongContext(200000, 2) }),
  'gemini-3-flash': makeRate(0.50, 0.05, 0.50, 3),

  'step-5-preview': makeRate(0.35, 0.07, 0.35, 1.40),
  'step-3': makeRate(0.35, 0.07, 0.35, 1.40),
  'step-2': makeRate(0.35, 0.07, 0.35, 1.40),
});

function toNonNeg(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

function cleanNumber(value) {
  if (!Number.isFinite(value)) return 0;
  const n = Number(value.toPrecision(12));
  return n === 0 ? 0 : n;
}

function roundTo(value, digits) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function resolveUsdToCny(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const candidate = opts.usdToCny !== undefined ? opts.usdToCny : opts.usdToCnyRate;
  const n = Number(candidate);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_USD_TO_CNY;
}

function normalizePeak(peak) {
  if (!peak || typeof peak !== 'object') return null;
  const factor = Number(peak.factor);
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 2;
  let rawWindows = peak.windows || peak.utcWindows || peak.hours;
  if (!Array.isArray(rawWindows)) rawWindows = [];
  const windows = [];
  for (const w of rawWindows) {
    let start;
    let end;
    if (Array.isArray(w)) {
      start = Number(w[0]);
      end = Number(w[1]);
    } else if (w && typeof w === 'object') {
      start = Number(w.startHour !== undefined ? w.startHour : (w.start !== undefined ? w.start : w.from));
      end = Number(w.endHour !== undefined ? w.endHour : (w.end !== undefined ? w.end : w.to));
    }
    if (Number.isFinite(start) && Number.isFinite(end)) windows.push({ start, end });
  }
  const days = Array.isArray(peak.days)
    ? peak.days.map(Number).filter((d) => Number.isFinite(d))
    : null;
  const out = {
    windows,
    factor: safeFactor,
    weekdaysOnly: peak.weekdaysOnly !== false,
  };
  if (days && days.length) out.days = days;
  return out;
}

function normalizeLongContext(longContext) {
  if (!longContext || typeof longContext !== 'object') return null;
  const threshold = Number(
    longContext.threshold !== undefined
      ? longContext.threshold
      : (longContext.thresholdTokens !== undefined ? longContext.thresholdTokens : longContext.minInput)
  );
  const factor = Number(longContext.factor !== undefined ? longContext.factor : longContext.multiplier);
  if (!Number.isFinite(threshold) || threshold < 0) return null;
  if (!Number.isFinite(factor) || factor <= 0) return null;
  return { threshold, factor };
}

function normalizeCustomRate(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const input = toNonNeg(
    entry.input !== undefined ? entry.input : (entry.inputUsd !== undefined ? entry.inputUsd : entry.prompt)
  );
  const output = toNonNeg(
    entry.output !== undefined ? entry.output : (entry.outputUsd !== undefined ? entry.outputUsd : entry.completion)
  );
  const cacheRead = toNonNeg(
    entry.cacheRead !== undefined
      ? entry.cacheRead
      : (entry.cache_read !== undefined ? entry.cache_read : entry.cachedInput)
  );
  const cacheWriteRaw = entry.cacheWrite !== undefined
    ? entry.cacheWrite
    : (entry.cache_write !== undefined ? entry.cache_write : entry.promptCacheWrite);
  const cacheWrite = cacheWriteRaw === undefined || cacheWriteRaw === null || cacheWriteRaw === ''
    ? input
    : toNonNeg(cacheWriteRaw);
  const rate = { input, cacheRead, cacheWrite, output };
  if (entry.isFree === true || entry.free === true) rate.isFree = true;
  const peak = normalizePeak(entry.peak);
  if (peak) rate.peak = peak;
  const longContext = normalizeLongContext(entry.longContext);
  if (longContext) rate.longContext = longContext;
  return rate;
}

function normalizeModelKey(value) {
  if (value === null || value === undefined) return '';
  let s = String(value).trim().toLowerCase();
  if (!s) return '';
  const slash = s.lastIndexOf('/');
  if (slash >= 0) s = s.slice(slash + 1);
  s = s.replace(/:[^:]*$/, '');
  return s.trim();
}

function modelCandidates(modelId) {
  const base = normalizeModelKey(modelId);
  if (!base) return [];
  const out = [];
  const add = (value) => {
    const s = value.trim();
    if (s && !out.includes(s)) out.push(s);
  };
  add(base);
  let cur = base;
  for (let i = 0; i < 4; i += 1) {
    const next = cur
      .replace(/[-_@](?:19|20)\d{2}[-_]?\d{2}[-_]?\d{2}$/, '')
      .replace(/[-_@](?:19|20)\d{6}$/, '')
      .replace(/[-_@](?:latest|stable)$/, '')
      .replace(/[-_@]v\d+$/, '')
      .trim();
    if (!next || next === cur) break;
    cur = next;
    add(cur);
  }
  return out;
}

function containsModelKey(haystack, key) {
  if (!haystack || !key) return false;
  const separators = /[-_.:/@\s]/;
  let index = haystack.indexOf(key);
  while (index !== -1) {
    const before = index > 0 ? haystack[index - 1] : '';
    const afterIndex = index + key.length;
    const after = afterIndex < haystack.length ? haystack[afterIndex] : '';
    if ((!before || separators.test(before)) && (!after || separators.test(after))) return true;
    index = haystack.indexOf(key, index + 1);
  }
  return false;
}

const BUILTIN_ENTRY_LIST = Object.freeze(
  Object.keys(BUILTIN_RATES).map((key) => Object.freeze({
    key: key.toLowerCase(),
    matchedKey: key,
    rate: BUILTIN_RATES[key],
  }))
);

function collectRates(customRates) {
  const map = new Map();
  for (const entry of BUILTIN_ENTRY_LIST) map.set(entry.key, entry);
  if (customRates && typeof customRates === 'object' && !Array.isArray(customRates)) {
    for (const rawKey of Object.keys(customRates)) {
      const key = normalizeModelKey(rawKey);
      if (!key) continue;
      const rate = normalizeCustomRate(customRates[rawKey]);
      if (!rate) continue;
      map.set(key, Object.freeze({ key, matchedKey: key, rate }));
    }
  }
  return Array.from(map.values());
}

function clonePeak(peak) {
  if (!peak) return null;
  const out = {
    windows: (peak.windows || []).map((w) => ({ start: w.start, end: w.end })),
    factor: peak.factor,
    weekdaysOnly: peak.weekdaysOnly !== false,
  };
  if (Array.isArray(peak.days)) out.days = peak.days.slice();
  return out;
}

function toResolvedRate(modelId, matchedKey, rate) {
  const out = {
    modelId,
    matchedKey,
    input: rate.input,
    cacheRead: rate.cacheRead,
    cacheWrite: rate.cacheWrite,
    output: rate.output,
    estimated: true,
  };
  if (rate.isFree) out.isFree = true;
  const peak = clonePeak(rate.peak);
  if (peak) out.peak = peak;
  if (rate.longContext) {
    out.longContext = { threshold: rate.longContext.threshold, factor: rate.longContext.factor };
  }
  return out;
}

function resolveModelRate(modelId, customRates) {
  const rawId = modelId === null || modelId === undefined ? '' : String(modelId).trim();
  if (!rawId) return null;
  const candidates = modelCandidates(rawId);
  if (!candidates.length) return null;
  const entries = collectRates(customRates);

  for (const candidate of candidates) {
    for (const entry of entries) {
      if (candidate === entry.key) return toResolvedRate(rawId, entry.matchedKey, entry.rate);
    }
  }

  const sorted = entries.slice().sort((a, b) => b.key.length - a.key.length);
  for (const entry of sorted) {
    for (const candidate of candidates) {
      if (containsModelKey(candidate, entry.key)) {
        return toResolvedRate(rawId, entry.matchedKey, entry.rate);
      }
    }
  }
  return null;
}

function parseTimestamp(timestamp) {
  if (timestamp === null || timestamp === undefined || timestamp === '') return 0;
  if (timestamp instanceof Date) {
    const ms = timestamp.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  if (typeof timestamp === 'number') {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 0;
    return timestamp < 1e12 && timestamp > 1e9 ? Math.round(timestamp * 1000) : Math.round(timestamp);
  }
  if (typeof timestamp === 'string') {
    const trimmed = timestamp.trim();
    if (!trimmed) return 0;
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 && num > 1e9 ? Math.round(num * 1000) : Math.round(num);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
  }
  return 0;
}

function peakMultiplier(rate, timestamp) {
  if (!rate || !rate.peak || timestamp === undefined || timestamp === null || timestamp === '') return 1;
  const ms = parseTimestamp(timestamp);
  if (!ms) return 1;
  const date = new Date(ms);
  const day = date.getUTCDay();
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const peak = rate.peak;
  if (Array.isArray(peak.days) && peak.days.length) {
    if (!peak.days.includes(day)) return 1;
  } else if (peak.weekdaysOnly !== false && (day === 0 || day === 6)) {
    return 1;
  }
  const factor = Number(peak.factor);
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  for (const window of peak.windows || []) {
    const start = Number(window.start);
    const end = Number(window.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end >= start) {
      if (hour >= start && hour < end) return safeFactor;
    } else if (hour >= start || hour < end) {
      return safeFactor;
    }
  }
  return 1;
}

function longContextMultiplier(rate, input) {
  const lc = rate && rate.longContext;
  if (!lc) return 1;
  const threshold = Number(lc.threshold);
  const factor = Number(lc.factor);
  if (!Number.isFinite(threshold) || !Number.isFinite(factor) || factor <= 0) return 1;
  return input >= threshold ? factor : 1;
}

function emptyEstimate() {
  return {
    costUsd: 0,
    costCny: 0,
    savedByCacheUsd: 0,
    savedByCacheCny: 0,
    matched: false,
    matchedKey: null,
    estimated: true,
  };
}

function computePartsCost(parts, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const usdToCny = resolveUsdToCny(opts);
  const rate = resolveModelRate(parts.model, opts.customRates || opts.rates);
  if (!rate) return emptyEstimate();

  const factor = peakMultiplier(rate, parts.timestamp) * longContextMultiplier(rate, parts.inputForContext);
  const baseCost = (
    parts.uncached * rate.input
    + parts.cacheRead * rate.cacheRead
    + parts.cacheWrite * rate.cacheWrite
    + parts.output * rate.output
  ) / 1e6;
  const costUsd = cleanNumber(Math.max(0, baseCost * factor));
  const savedBase = (parts.cacheRead * Math.max(0, rate.input - rate.cacheRead)) / 1e6;
  const savedByCacheUsd = cleanNumber(Math.max(0, savedBase * factor));
  return {
    costUsd,
    costCny: cleanNumber(Math.max(0, costUsd * usdToCny)),
    savedByCacheUsd,
    savedByCacheCny: cleanNumber(Math.max(0, savedByCacheUsd * usdToCny)),
    matched: true,
    matchedKey: rate.matchedKey,
    estimated: true,
  };
}

function estimateCallCost(call, options) {
  const src = call && typeof call === 'object' ? call : {};
  const input = toNonNeg(src.input);
  const rawCacheRead = toNonNeg(src.cacheRead);
  const cacheRead = Math.min(rawCacheRead, input);
  const uncached = Math.max(0, input - cacheRead);
  const cacheWrite = toNonNeg(src.cacheWrite);
  const output = toNonNeg(src.output);
  return computePartsCost({
    model: src.model,
    uncached,
    cacheRead,
    cacheWrite,
    output,
    inputForContext: input,
    timestamp: src.timestamp,
  }, options);
}

function hasExplicitUncached(bucket) {
  if (!bucket || bucket.uncachedInput === undefined || bucket.uncachedInput === null || bucket.uncachedInput === '') {
    return false;
  }
  const n = Number(bucket.uncachedInput);
  return Number.isFinite(n) && n >= 0;
}

function bucketStats(bucket) {
  const b = bucket && typeof bucket === 'object' ? bucket : {};
  const rawInput = toNonNeg(b.input);
  const rawCacheRead = toNonNeg(b.cacheRead);
  const output = toNonNeg(b.output);
  const cacheWrite = toNonNeg(b.cacheWrite);
  if (hasExplicitUncached(b)) {
    const uncached = Number(b.uncachedInput);
    const cacheRead = rawCacheRead;
    const input = Math.max(rawInput, uncached + cacheRead);
    return {
      input,
      cacheRead,
      uncached,
      output,
      cacheWrite,
      hasExplicitUncached: true,
      tokens: uncached + cacheRead + output + cacheWrite,
    };
  }
  const cacheRead = Math.min(rawCacheRead, rawInput);
  const uncached = Math.max(0, rawInput - cacheRead);
  return {
    input: rawInput,
    cacheRead,
    uncached,
    output,
    cacheWrite,
    hasExplicitUncached: false,
    tokens: rawInput + output + cacheWrite,
  };
}

function estimateBucketCost(bucket, options) {
  const b = bucket && typeof bucket === 'object' ? bucket : {};
  const stats = bucketStats(b);
  return computePartsCost({
    model: b.model,
    uncached: stats.uncached,
    cacheRead: stats.cacheRead,
    cacheWrite: stats.cacheWrite,
    output: stats.output,
    inputForContext: stats.input,
    timestamp: undefined,
  }, options);
}

function estimateBreakdownCost(modelsArray, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const usdToCny = resolveUsdToCny(opts);
  const list = Array.isArray(modelsArray) ? modelsArray : [];
  const byModel = [];
  const unpricedModels = [];
  let totalUsd = 0;
  let totalSavedUsd = 0;
  let pricedTokens = 0;
  let totalTokens = 0;

  for (const rawEntry of list) {
    const entry = rawEntry && typeof rawEntry === 'object' ? rawEntry : {};
    const rawModel = entry.model !== undefined
      ? entry.model
      : (entry.modelId !== undefined ? entry.modelId : entry.name);
    const model = rawModel === null || rawModel === undefined ? '' : String(rawModel);
    const stats = bucketStats(entry);
    const calls = toNonNeg(entry.calls);
    const estimate = estimateBucketCost({
      model,
      input: entry.input,
      output: entry.output,
      cacheRead: entry.cacheRead,
      cacheWrite: entry.cacheWrite,
      uncachedInput: entry.uncachedInput,
    }, opts);

    totalTokens += stats.tokens;
    if (estimate.matched) {
      pricedTokens += stats.tokens;
    } else if (!unpricedModels.includes(model)) {
      unpricedModels.push(model);
    }
    totalUsd += estimate.costUsd;
    totalSavedUsd += estimate.savedByCacheUsd;

    byModel.push({
      model,
      calls,
      input: stats.input,
      output: stats.output,
      cacheRead: stats.cacheRead,
      cacheWrite: stats.cacheWrite,
      tokens: stats.tokens,
      costUsd: estimate.costUsd,
      costCny: estimate.costCny,
      savedByCacheUsd: estimate.savedByCacheUsd,
      savedByCacheCny: estimate.savedByCacheCny,
      matched: estimate.matched,
      matchedKey: estimate.matchedKey,
    });
  }

  const cleanedTotalUsd = cleanNumber(Math.max(0, totalUsd));
  const cleanedSavedUsd = cleanNumber(Math.max(0, totalSavedUsd));
  const coveragePct = totalTokens > 0 ? roundTo((pricedTokens / totalTokens) * 100, 2) : 0;

  return {
    totalUsd: cleanedTotalUsd,
    totalCny: cleanNumber(Math.max(0, cleanedTotalUsd * usdToCny)),
    savedByCacheUsd: cleanedSavedUsd,
    savedByCacheCny: cleanNumber(Math.max(0, cleanedSavedUsd * usdToCny)),
    pricedTokens,
    totalTokens,
    coveragePct,
    usdToCny,
    byModel,
    unpricedModels,
    estimated: true,
  };
}

function computeSubscriptionRoi(input) {
  const src = input && typeof input === 'object' ? input : {};
  const totalCostCny = toNonNeg(src.totalCostCny);
  const days = toNonNeg(src.days);
  const monthlyPriceCny = toNonNeg(src.monthlyPriceCny);
  const hasPlan = monthlyPriceCny > 0;
  const dailyRaw = days > 0 ? totalCostCny / days : 0;
  const monthlyRaw = days > 0 ? (totalCostCny / days) * 30 : 0;
  const dailyAvgCny = roundTo(dailyRaw, 2);
  const monthlyEquivalentCny = roundTo(monthlyRaw, 2);
  const roiRatio = hasPlan && monthlyEquivalentCny > 0
    ? roundTo(monthlyEquivalentCny / monthlyPriceCny, 4)
    : 0;
  const paybackPct = roundTo(roiRatio * 100, 2);
  return {
    monthlyEquivalentCny,
    roiRatio,
    paybackPct,
    dailyAvgCny,
    monthlyPriceCny,
    hasPlan,
  };
}

function formatMoney(amount, currency) {
  const n = Number(amount);
  const safe = Number.isFinite(n) ? n : 0;
  const code = String(currency === undefined || currency === null ? 'USD' : currency).trim().toUpperCase();
  const symbol = code === 'CNY' || code === 'RMB' || code === '¥' ? '¥' : '$';
  const sign = safe < 0 ? '-' : '';
  return sign + symbol + Math.abs(safe).toFixed(2);
}

module.exports = {
  DEFAULT_USD_TO_CNY,
  BUILTIN_RATES,
  resolveModelRate,
  estimateCallCost,
  estimateBucketCost,
  estimateBreakdownCost,
  computeSubscriptionRoi,
  formatMoney,
};
