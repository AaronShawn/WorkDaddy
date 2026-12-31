'use strict';

/**
 * Self-contained usage report generator for WorkDaddy.
 *
 * Renders a Markdown report and a single-file HTML report (inline CSS + inline
 * SVG, no external fonts/scripts/images). All dynamic text is HTML-escaped.
 * Account labels/UIDs can be redacted for safe sharing.
 */

const { estimateBreakdownCost, formatMoney, DEFAULT_USD_TO_CNY } = require('./usage-pricing');

const GITHUB_URL = 'https://github.com/Ghost64847/WorkDaddy';
const THEMES = new Set(['obsidian', 'eye-care', 'light']);
const TIERS = new Set(['bronze', 'silver', 'gold', 'diamond', 'mythic']);
const DEFAULT_TITLE = 'WorkDaddy 用量报告';
const PRIVACY_TEXT = '本报告完全在本地生成，未包含对话内容';

function toNonNeg(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

function readFiniteNonNeg(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function pickNonNeg(...values) {
  const value = readFiniteNonNeg(...values);
  return value === null ? 0 : value;
}

function pickPositive(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEFAULT_USD_TO_CNY;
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

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return ch;
    }
  });
}

function escapeMdCell(value) {
  return escapeHtml(value).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function formatInt(value) {
  const n = Math.round(toNonNeg(value));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function trimFixed(value) {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

function formatTokens(value) {
  const n = toNonNeg(value);
  if (n >= 1e12) return trimFixed(n / 1e12) + 'T';
  if (n >= 1e9) return trimFixed(n / 1e9) + 'B';
  if (n >= 1e6) return trimFixed(n / 1e6) + 'M';
  if (n >= 1e3) return trimFixed(n / 1e3) + 'K';
  return trimFixed(n);
}

function tokenValue(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number' || typeof value === 'string') return toNonNeg(value);
  if (typeof value !== 'object') return 0;
  for (const key of ['total', 'tokens', 'totalTokens', 'totalProcessed', 'processed', 'value', 'count']) {
    if (value[key] !== undefined) {
      const n = Number(value[key]);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  const input = toNonNeg(value.input !== undefined ? value.input : value.inputTokens);
  const output = toNonNeg(value.output !== undefined ? value.output : value.outputTokens);
  const cacheWrite = toNonNeg(value.cacheWrite !== undefined ? value.cacheWrite : value.cacheWriteTokens);
  return input + output + cacheWrite;
}

function normalizeDateText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const date = new Date(value < 1e12 && value > 1e9 ? value * 1000 : value);
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
    return '';
  }
  return String(value).trim();
}

function normalizeModels(rawModels) {
  const source = Array.isArray(rawModels) ? rawModels : [];
  const out = [];
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const rawModel = item.model !== undefined
      ? item.model
      : (item.modelId !== undefined ? item.modelId : (item.name !== undefined ? item.name : item.id));
    const model = rawModel === null || rawModel === undefined ? '' : String(rawModel).trim();
    const input = toNonNeg(item.input !== undefined ? item.input : item.inputTokens);
    const output = toNonNeg(item.output !== undefined ? item.output : item.outputTokens);
    const cacheRead = toNonNeg(item.cacheRead !== undefined ? item.cacheRead : item.cacheReadTokens);
    const cacheWrite = toNonNeg(item.cacheWrite !== undefined ? item.cacheWrite : item.cacheWriteTokens);
    const calls = toNonNeg(item.calls !== undefined ? item.calls : item.callCount);
    out.push({ model, input, output, cacheRead, cacheWrite, calls });
  }
  return out;
}

function aggregateTokens(models, base) {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  if (models.length) {
    for (const model of models) {
      input += model.input;
      output += model.output;
      cacheRead += model.cacheRead;
      cacheWrite += model.cacheWrite;
    }
  } else {
    const sources = [base, base.tokens, base.total, base.allTime, base.month, base.year];
    for (const source of sources) {
      if (!source || typeof source !== 'object') continue;
      const hasFields = ['input', 'output', 'cacheRead', 'cacheWrite'].some((key) => (
        source[key] !== undefined || source[key + 'Tokens'] !== undefined
      ));
      if (!hasFields) continue;
      input = toNonNeg(source.input !== undefined ? source.input : source.inputTokens);
      output = toNonNeg(source.output !== undefined ? source.output : source.outputTokens);
      cacheRead = toNonNeg(source.cacheRead !== undefined ? source.cacheRead : source.cacheReadTokens);
      cacheWrite = toNonNeg(source.cacheWrite !== undefined ? source.cacheWrite : source.cacheWriteTokens);
      break;
    }
  }
  const cacheReadEff = Math.min(cacheRead, input);
  const uncached = Math.max(0, input - cacheReadEff);
  const totalProcessed = input + output + cacheWrite;
  const hitRate = input > 0 ? (cacheReadEff / input) * 100 : 0;
  return {
    input,
    output,
    cacheRead,
    cacheReadEff,
    uncached,
    cacheWrite,
    totalProcessed,
    hitRate,
  };
}

function extractSummary(data) {
  const raw = data && typeof data === 'object' ? data : {};
  const base = {};
  if (raw.summary && typeof raw.summary === 'object') Object.assign(base, raw.summary);
  for (const key of Object.keys(raw)) {
    if (key !== 'summary' && raw[key] !== undefined) base[key] = raw[key];
  }

  const models = normalizeModels(base.models !== undefined ? base.models : raw.models);
  const rawActivity = Array.isArray(base.activityDays)
    ? base.activityDays
    : (Array.isArray(raw.activityDays) ? raw.activityDays : []);
  const activityDays = [];
  for (const item of rawActivity) {
    if (!item || typeof item !== 'object') continue;
    const day = typeof item.day === 'string' ? item.day.trim() : '';
    if (!day) continue;
    const total = toNonNeg(item.total !== undefined ? item.total : item.tokens);
    activityDays.push({ day, total });
  }

  const allTime = tokenValue(base.allTime !== undefined ? base.allTime : base.total);
  const today = tokenValue(base.today);
  const month = tokenValue(base.month);
  const year = tokenValue(base.year);

  let activeDays;
  if (base.activeDays !== undefined && base.activeDays !== null && base.activeDays !== '') {
    activeDays = toNonNeg(base.activeDays);
  } else if (activityDays.length) {
    activeDays = new Set(activityDays.map((item) => item.day)).size;
  } else {
    activeDays = 0;
  }

  const uniqueCalls = pickNonNeg(base.uniqueCalls, base.calls);
  const duplicateRefs = pickNonNeg(base.duplicateRefs, base.duplicates);
  const accountRaw = base.accountLabel !== undefined
    ? base.accountLabel
    : (base.accountName !== undefined ? base.accountName : base.account);
  const accountLabel = accountRaw === null || accountRaw === undefined ? '' : String(accountRaw).trim();

  let subagentTokens = 0;
  let subagentCalls = 0;
  if (base.subagent !== undefined) {
    if (typeof base.subagent === 'number' || typeof base.subagent === 'string') {
      subagentTokens = toNonNeg(base.subagent);
    } else if (base.subagent && typeof base.subagent === 'object') {
      const sub = base.subagent;
      subagentTokens = pickNonNeg(sub.tokens, sub.total, sub.totalTokens, sub.allTime, sub.processed, sub.value);
      if (!subagentTokens && (sub.input !== undefined || sub.output !== undefined)) {
        subagentTokens = tokenValue(sub);
      }
      subagentCalls = pickNonNeg(sub.calls, sub.callCount, sub.count, sub.uniqueCalls);
    }
  }
  subagentTokens = pickNonNeg(
    base.subagentTokens,
    base.subagentTokenTotal,
    subagentTokens
  );
  subagentCalls = pickNonNeg(
    base.subagentCalls,
    base.subagentCallCount,
    subagentCalls
  );

  const tokens = aggregateTokens(models, base);

  return {
    raw,
    base,
    allTime,
    today,
    month,
    year,
    activeDays,
    coverageStart: normalizeDateText(base.coverageStart !== undefined ? base.coverageStart : base.startDate),
    coverageEnd: normalizeDateText(base.coverageEnd !== undefined ? base.coverageEnd : base.endDate),
    uniqueCalls,
    duplicateRefs,
    models,
    activityDays,
    accountLabel,
    tokens,
    subagentTokens,
    subagentCalls,
    usdToCny: pickPositive(base.usdToCny, base.usdToCnyRate),
  };
}

function resolveCost(summary, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const usdToCny = pickPositive(opts.usdToCny, summary.usdToCny, DEFAULT_USD_TO_CNY);
  const rawCost = summary.base.cost !== undefined ? summary.base.cost : summary.base.estimatedCost;
  let totalUsd = null;
  let totalCny = null;
  let savedUsd = null;
  let savedCny = null;

  if (typeof rawCost === 'number' || typeof rawCost === 'string') {
    totalUsd = readFiniteNonNeg(rawCost);
    if (totalUsd !== null) totalCny = cleanNumber(totalUsd * usdToCny);
  } else if (rawCost && typeof rawCost === 'object') {
    totalUsd = readFiniteNonNeg(rawCost.totalUsd, rawCost.costUsd, rawCost.usd);
    totalCny = readFiniteNonNeg(rawCost.totalCny, rawCost.costCny, rawCost.cny);
    savedUsd = readFiniteNonNeg(rawCost.savedByCacheUsd, rawCost.cacheSavedUsd, rawCost.savedUsd);
    savedCny = readFiniteNonNeg(rawCost.savedByCacheCny, rawCost.cacheSavedCny, rawCost.savedCny);
  }

  const provided = totalUsd !== null || totalCny !== null || savedUsd !== null || savedCny !== null;
  if (provided) {
    if (totalUsd === null && totalCny !== null) totalUsd = cleanNumber(totalCny / usdToCny);
    if (totalCny === null && totalUsd !== null) totalCny = cleanNumber(totalUsd * usdToCny);
    if (savedUsd === null && savedCny !== null) savedUsd = cleanNumber(savedCny / usdToCny);
    if (savedCny === null && savedUsd !== null) savedCny = cleanNumber(savedUsd * usdToCny);
    return {
      totalUsd: cleanNumber(totalUsd || 0),
      totalCny: cleanNumber(totalCny || 0),
      savedByCacheUsd: cleanNumber(savedUsd || 0),
      savedByCacheCny: cleanNumber(savedCny || 0),
      usdToCny,
      estimated: true,
    };
  }

  if (summary.models.length) {
    const breakdown = estimateBreakdownCost(summary.models, { usdToCny });
    return {
      totalUsd: breakdown.totalUsd,
      totalCny: breakdown.totalCny,
      savedByCacheUsd: breakdown.savedByCacheUsd,
      savedByCacheCny: breakdown.savedByCacheCny,
      usdToCny,
      estimated: true,
    };
  }

  return {
    totalUsd: 0,
    totalCny: 0,
    savedByCacheUsd: 0,
    savedByCacheCny: 0,
    usdToCny,
    estimated: true,
  };
}

function progressPct(value, target) {
  const v = toNonNeg(value);
  const t = toNonNeg(target);
  if (!(t > 0)) return v > 0 ? 100 : 0;
  if (!(v > 0)) return 0;
  return Math.max(0, Math.min(100, roundTo((v / t) * 100, 1)));
}

function tokenMilestone(id, title, subtitle, tier, value, target) {
  return {
    id,
    title,
    subtitle,
    tier,
    unlocked: value >= target,
    progressPct: progressPct(value, target),
    metricText: `${formatTokens(value)} / ${formatTokens(target)} tokens`,
  };
}

function computeMilestonesFromSummary(summary) {
  const allTime = summary.allTime;
  const activeDays = summary.activeDays;
  const modelCount = summary.models.length;
  const hitRate = summary.tokens.hitRate;
  const subagentTokens = summary.subagentTokens;
  const subagentCalls = summary.subagentCalls;

  let streakTier = 'bronze';
  if (activeDays >= 180) streakTier = 'gold';
  else if (activeDays >= 90) streakTier = 'silver';

  const subagentUnlocked = subagentTokens >= 100000000 || subagentCalls >= 500;
  const subagentProgress = subagentUnlocked
    ? 100
    : Math.max(
      progressPct(subagentTokens, 100000000),
      progressPct(subagentCalls, 500)
    );

  return [
    tokenMilestone(
      'first-step',
      'First Step',
      '累计处理 10 万 tokens',
      'bronze',
      allTime,
      100000
    ),
    tokenMilestone(
      'rising-builder',
      'Rising Builder',
      '累计处理 1 亿 tokens',
      'silver',
      allTime,
      100000000
    ),
    tokenMilestone(
      'billion-club',
      'Billion Club',
      '累计处理 10 亿 tokens',
      'gold',
      allTime,
      1000000000
    ),
    tokenMilestone(
      'ten-billion-titan',
      'Ten-Billion Titan',
      '累计处理 100 亿 tokens',
      'mythic',
      allTime,
      10000000000
    ),
    {
      id: 'cache-master',
      title: 'Cache Master',
      subtitle: '整体缓存命中率达到 90%',
      tier: 'diamond',
      unlocked: hitRate >= 90,
      progressPct: progressPct(hitRate, 90),
      metricText: `${hitRate.toFixed(1)}% / 90%`,
    },
    {
      id: 'streak-keeper',
      title: 'Streak Keeper',
      subtitle: '活跃 30 / 90 / 180 天',
      tier: streakTier,
      unlocked: activeDays >= 30,
      progressPct: progressPct(activeDays, 30),
      metricText: `${formatInt(activeDays)} 天（30 / 90 / 180 阶梯）`,
    },
    {
      id: 'multi-model-explorer',
      title: 'Multi-Model Explorer',
      subtitle: '使用 5 种以上模型',
      tier: 'silver',
      unlocked: modelCount >= 5,
      progressPct: progressPct(modelCount, 5),
      metricText: `${modelCount} / 5 种模型`,
    },
    {
      id: 'subagent-commander',
      title: 'Subagent Commander',
      subtitle: '子代理累计 1 亿 tokens 或 500 次调用',
      tier: 'diamond',
      unlocked: subagentUnlocked,
      progressPct: subagentProgress,
      metricText: `${formatTokens(subagentTokens)} tokens / ${formatInt(subagentCalls)} 次调用`,
    },
  ];
}

function computeMilestones(summary) {
  return computeMilestonesFromSummary(extractSummary(summary));
}

function accountDisplayOf(summary, redact) {
  if (redact) return '已脱敏账号';
  return summary.accountLabel || '未提供账号';
}

function coverageTextOf(summary) {
  if (summary.coverageStart && summary.coverageEnd) {
    return `${summary.coverageStart} 至 ${summary.coverageEnd}`;
  }
  return summary.coverageStart || summary.coverageEnd || '暂无覆盖记录';
}

function resolveReportOptions(options, isHtml) {
  const opts = options && typeof options === 'object' ? options : {};
  const theme = isHtml && THEMES.has(opts.theme) ? opts.theme : 'obsidian';
  return {
    title: opts.title !== undefined && opts.title !== null && String(opts.title).trim()
      ? String(opts.title).trim()
      : DEFAULT_TITLE,
    theme,
    redactAccount: opts.redactAccount === true,
    includeCost: opts.includeCost !== false,
    brandFooter: opts.brandFooter,
    usdToCny: opts.usdToCny,
  };
}

function footerLabelOf(brandFooter) {
  if (typeof brandFooter === 'string' && brandFooter.trim()) return brandFooter.trim();
  return 'WorkDaddy · 本地用量报告';
}

/* -------------------------------------------------------------------------- */
/* Markdown                                                                   */
/* -------------------------------------------------------------------------- */

function renderUsageReportMarkdown(data, options) {
  const opts = resolveReportOptions(options, false);
  const summary = extractSummary(data);
  const cost = resolveCost(summary, opts);
  const milestones = computeMilestonesFromSummary(summary);
  const tokens = summary.tokens;
  const accountDisplay = accountDisplayOf(summary, opts.redactAccount);
  const coverage = coverageTextOf(summary);
  const unlockedCount = milestones.filter((m) => m.unlocked).length;
  const lines = [];

  lines.push(`# ${escapeHtml(opts.title)}`);
  lines.push('');
  lines.push(`- 账号：${escapeHtml(accountDisplay)}`);
  lines.push(`- 覆盖区间：${escapeHtml(coverage)}`);
  lines.push(`- 活跃天数：${escapeHtml(formatInt(summary.activeDays))} 天`);
  if (summary.uniqueCalls > 0) {
    lines.push(`- 唯一调用：${escapeHtml(formatInt(summary.uniqueCalls))} 次`);
  }
  if (summary.duplicateRefs > 0) {
    lines.push(`- 重复引用：${escapeHtml(formatInt(summary.duplicateRefs))} 条`);
  }
  lines.push('');
  lines.push('## 用量总览');
  lines.push('');
  lines.push('| 周期 | Tokens |');
  lines.push('| --- | ---: |');
  lines.push(`| 累计 | **${escapeHtml(formatInt(summary.allTime))}** (${escapeHtml(formatTokens(summary.allTime))}) |`);
  lines.push(`| 今日 | ${escapeHtml(formatInt(summary.today))} (${escapeHtml(formatTokens(summary.today))}) |`);
  lines.push(`| 本月 | ${escapeHtml(formatInt(summary.month))} (${escapeHtml(formatTokens(summary.month))}) |`);
  lines.push(`| 本年 | ${escapeHtml(formatInt(summary.year))} (${escapeHtml(formatTokens(summary.year))}) |`);
  lines.push('');

  if (opts.includeCost) {
    lines.push('## 参考 API 价值（估算）');
    lines.push('');
    lines.push(`- 估算 API 价值：${formatMoney(cost.totalUsd, 'USD')} / ${formatMoney(cost.totalCny, 'CNY')}`);
    lines.push(`- 缓存节省：${formatMoney(cost.savedByCacheUsd, 'USD')} / ${formatMoney(cost.savedByCacheCny, 'CNY')}`);
    lines.push('');
    lines.push('> 以上金额仅为基于公开参考单价的估算，不代表实际账单或订阅费用。');
    lines.push('');
  }

  lines.push('## Token 构成与缓存');
  lines.push('');
  lines.push(`- 未缓存输入：${escapeHtml(formatInt(tokens.uncached))} (${escapeHtml(formatTokens(tokens.uncached))})`);
  lines.push(`- 缓存读取：${escapeHtml(formatInt(tokens.cacheReadEff))} (${escapeHtml(formatTokens(tokens.cacheReadEff))})`);
  lines.push(`- 缓存写入：${escapeHtml(formatInt(tokens.cacheWrite))} (${escapeHtml(formatTokens(tokens.cacheWrite))})`);
  lines.push(`- 输出：${escapeHtml(formatInt(tokens.output))} (${escapeHtml(formatTokens(tokens.output))})`);
  lines.push(`- 缓存命中率：${tokens.hitRate.toFixed(1)}%`);
  lines.push('');

  lines.push('## 模型分布');
  lines.push('');
  if (summary.models.length) {
    const sorted = summary.models.slice().sort((a, b) => modelTokens(b) - modelTokens(a));
    const grandTotal = sorted.reduce((sum, item) => sum + modelTokens(item), 0);
    lines.push('| 模型 | Tokens | 占比 | 命中率 | 调用 |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    for (const model of sorted) {
      const count = modelTokens(model);
      const share = grandTotal > 0 ? (count / grandTotal) * 100 : 0;
      const hitRate = modelHitRate(model);
      lines.push(
        `| ${escapeMdCell(model.model || '未知模型')} | ${escapeHtml(formatInt(count))} (${escapeHtml(formatTokens(count))}) | ${share.toFixed(1)}% | ${hitRate.toFixed(1)}% | ${escapeHtml(formatInt(model.calls))} |`
      );
    }
  } else {
    lines.push('暂无模型调用数据。');
  }
  lines.push('');

  lines.push(`## 里程碑（已解锁 ${unlockedCount} / ${milestones.length}）`);
  lines.push('');
  for (const milestone of milestones) {
    const mark = milestone.unlocked ? 'x' : ' ';
    lines.push(
      `- [${mark}] **${escapeHtml(milestone.title)}**（${escapeHtml(milestone.tier)}）- ${escapeHtml(milestone.subtitle)} · ${escapeHtml(milestone.metricText)}`
    );
  }
  lines.push('');

  lines.push('## 隐私说明');
  lines.push('');
  const privacyExtra = opts.redactAccount
    ? '账号信息已脱敏。'
    : '账号信息未脱敏，公开分享前建议开启脱敏。';
  lines.push(`${PRIVACY_TEXT}。${privacyExtra}`);
  if (opts.includeCost) {
    lines.push('');
    lines.push('金额为参考估算，非实际账单。');
  }

  if (opts.brandFooter !== false) {
    lines.push('');
    lines.push('---');
    lines.push(`${footerLabelOf(opts.brandFooter)} · GitHub: ${GITHUB_URL}`);
  }

  return lines.join('\n') + '\n';
}

/* -------------------------------------------------------------------------- */
/* Shared model helpers                                                       */
/* -------------------------------------------------------------------------- */

function modelTokens(model) {
  return toNonNeg(model.input) + toNonNeg(model.output) + toNonNeg(model.cacheWrite);
}

function modelHitRate(model) {
  const input = toNonNeg(model.input);
  if (input <= 0) return 0;
  const cacheRead = Math.min(toNonNeg(model.cacheRead), input);
  return (cacheRead / input) * 100;
}

/* -------------------------------------------------------------------------- */
/* HTML                                                                       */
/* -------------------------------------------------------------------------- */

function renderCacheBarSvg(tokens) {
  const segments = [
    { label: '未缓存输入', value: tokens.uncached, cls: 'seg-uncached' },
    { label: '缓存读取', value: tokens.cacheReadEff, cls: 'seg-cache' },
    { label: '输出', value: tokens.output, cls: 'seg-output' },
  ];
  if (tokens.cacheWrite > 0) {
    segments.push({ label: '缓存写入', value: tokens.cacheWrite, cls: 'seg-write' });
  }
  const total = tokens.totalProcessed;
  const rects = [];
  if (total > 0) {
    let x = 0;
    for (const segment of segments) {
      if (segment.value <= 0) continue;
      const width = (segment.value / total) * 1000;
      rects.push(
        `<rect x="${x.toFixed(2)}" y="0" width="${width.toFixed(2)}" height="28" class="${segment.cls}"></rect>`
      );
      x += width;
    }
  }
  const legend = segments.map((segment) => {
    const pct = total > 0 ? (segment.value / total) * 100 : 0;
    return `<div class="legend-item"><span class="legend-dot ${segment.cls}"></span><span class="legend-label">${segment.label}</span><span class="legend-value">${escapeHtml(formatTokens(segment.value))} · ${pct.toFixed(1)}%</span></div>`;
  }).join('');

  return `
    <div class="cache-bar-wrap">
      <svg class="cache-bar" viewBox="0 0 1000 28" preserveAspectRatio="none" role="img" aria-label="Token 构成">
        <rect x="0" y="0" width="1000" height="28" class="seg-track"></rect>
        ${rects.join('')}
      </svg>
    </div>
    <div class="legend">${legend}<div class="legend-item legend-hit"><span class="legend-dot seg-hit"></span><span class="legend-label">缓存命中率</span><span class="legend-value">${tokens.hitRate.toFixed(1)}%</span></div></div>
  `;
}

function parseDay(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function renderHeatmapSvg(activityDays, coverageEnd) {
  if (!Array.isArray(activityDays) || activityDays.length === 0) return '';
  const byDay = new Map();
  let latest = null;
  let max = 0;
  for (const item of activityDays) {
    if (!item || typeof item !== 'object') continue;
    const date = parseDay(item.day);
    if (!date) continue;
    const key = isoDay(date);
    const total = toNonNeg(item.total);
    const previous = byDay.get(key) || 0;
    const next = previous + total;
    byDay.set(key, next);
    if (next > max) max = next;
    if (!latest || date.getTime() > latest.getTime()) latest = date;
  }
  if (!byDay.size) return '';

  let end = parseDay(coverageEnd);
  if (!end) end = latest || new Date();
  const alignedEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  alignedEnd.setUTCDate(alignedEnd.getUTCDate() + (6 - alignedEnd.getUTCDay()));
  const days = 52 * 7;
  const start = new Date(alignedEnd);
  start.setUTCDate(alignedEnd.getUTCDate() - (days - 1));

  const scale = max > 0 ? max : 1;
  const rects = [];
  for (let i = 0; i < days; i += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + i);
    const key = isoDay(date);
    const total = byDay.get(key) || 0;
    let level = 0;
    if (total > 0) {
      const ratio = total / scale;
      if (ratio >= 0.75) level = 4;
      else if (ratio >= 0.5) level = 3;
      else if (ratio >= 0.25) level = 2;
      else level = 1;
    }
    const col = Math.floor(i / 7);
    const row = i % 7;
    rects.push(
      `<rect x="${col * 10}" y="${row * 10}" width="8" height="8" rx="2" class="heat-cell heat-${level}"><title>${escapeHtml(key)} · ${escapeHtml(formatTokens(total))}</title></rect>`
    );
  }
  return `<svg class="heatmap" viewBox="0 0 520 70" role="img" aria-label="最近 52 周活跃热力图">${rects.join('')}</svg>`;
}

function renderEmblemSvg(tier, unlocked) {
  const safeTier = TIERS.has(tier) ? tier : 'bronze';
  let inner = '';
  switch (safeTier) {
    case 'bronze':
      inner = '<circle cx="24" cy="24" r="7" class="emblem-inner"></circle>';
      break;
    case 'silver':
      inner = '<rect x="17" y="17" width="14" height="14" rx="2" class="emblem-inner"></rect>';
      break;
    case 'gold':
      inner = '<polygon points="24,13 35,24 24,35 13,24" class="emblem-inner"></polygon>';
      break;
    case 'diamond':
      inner = '<polygon points="24,12 36,24 24,36 12,24" class="emblem-inner"></polygon><circle cx="24" cy="24" r="3" class="emblem-core"></circle>';
      break;
    default:
      inner = '<polygon points="24,12 30,20 39,21 32,28 34,37 24,32 14,37 16,28 9,21 18,20" class="emblem-inner"></polygon>';
      break;
  }
  const lock = unlocked
    ? ''
    : '<g class="emblem-lock"><rect x="19" y="23" width="10" height="9" rx="2"></rect><path d="M21 23v-3a3 3 0 0 1 6 0v3" fill="none" stroke-width="2.4"></path></g>';
  return `<svg class="emblem" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><polygon class="emblem-outer" points="24,3 42,13 42,35 24,45 6,35 6,13"></polygon><polygon class="emblem-frame" points="24,8 37.5,15.5 37.5,32.5 24,40 10.5,32.5 10.5,15.5"></polygon>${inner}${lock}</svg>`;
}

function renderPeriodsHtml(summary) {
  const cards = [
    { label: '累计', value: summary.allTime },
    { label: '今日', value: summary.today },
    { label: '本月', value: summary.month },
    { label: '本年', value: summary.year },
  ];
  return `
    <section class="periods" aria-label="周期用量">
      ${cards.map((card) => `
        <div class="period-card">
          <div class="period-label">${card.label}</div>
          <div class="period-value">${escapeHtml(formatTokens(card.value))}</div>
          <div class="period-exact">${escapeHtml(formatInt(card.value))} tokens</div>
        </div>
      `).join('')}
    </section>
  `;
}

function renderCostHtml(cost, includeCost) {
  if (!includeCost) return '';
  return `
    <section class="panel cost-panel">
      <div class="section-head">
        <h2>参考 API 价值</h2>
        <span class="section-note">按公开参考单价估算</span>
      </div>
      <div class="cost-grid">
        <div class="cost-card">
          <div class="cost-label">估算 API 价值</div>
          <div class="cost-value">${escapeHtml(formatMoney(cost.totalUsd, 'USD'))} <span class="cost-cny">/ ${escapeHtml(formatMoney(cost.totalCny, 'CNY'))}</span></div>
        </div>
        <div class="cost-card">
          <div class="cost-label">缓存节省</div>
          <div class="cost-value">${escapeHtml(formatMoney(cost.savedByCacheUsd, 'USD'))} <span class="cost-cny">/ ${escapeHtml(formatMoney(cost.savedByCacheCny, 'CNY'))}</span></div>
        </div>
      </div>
      <p class="disclaimer">以上金额仅为基于公开参考单价的估算，不代表实际账单或订阅费用。</p>
    </section>
  `;
}

function renderCacheHtml(tokens) {
  return `
    <section class="panel">
      <div class="section-head">
        <h2>Token 构成与缓存</h2>
        <span class="section-note">已处理 ${escapeHtml(formatTokens(tokens.totalProcessed))} tokens</span>
      </div>
      ${renderCacheBarSvg(tokens)}
    </section>
  `;
}

function renderHeatmapHtml(summary) {
  const svg = renderHeatmapSvg(summary.activityDays, summary.coverageEnd);
  if (!svg) return '';
  return `
    <section class="panel">
      <div class="section-head">
        <h2>活跃热力图</h2>
        <span class="section-note">最近 52 周</span>
      </div>
      <div class="heatmap-wrap">${svg}</div>
      <div class="heatmap-legend">
        <span>少</span>
        <i class="heat-swatch heat-0"></i>
        <i class="heat-swatch heat-1"></i>
        <i class="heat-swatch heat-2"></i>
        <i class="heat-swatch heat-3"></i>
        <i class="heat-swatch heat-4"></i>
        <span>多</span>
      </div>
    </section>
  `;
}

function renderModelsHtml(models) {
  if (!models.length) {
    return `
      <section class="panel">
        <div class="section-head"><h2>模型分布</h2><span class="section-note">Top Models</span></div>
        <p class="empty">暂无模型调用数据。</p>
      </section>
    `;
  }
  const sorted = models.slice().sort((a, b) => modelTokens(b) - modelTokens(a));
  const grandTotal = sorted.reduce((sum, item) => sum + modelTokens(item), 0);
  const rows = sorted.map((model) => {
    const count = modelTokens(model);
    const share = grandTotal > 0 ? (count / grandTotal) * 100 : 0;
    const hitRate = modelHitRate(model);
    const name = model.model || '未知模型';
    return `
      <div class="model-row">
        <div class="model-head">
          <span class="model-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
          <span class="model-meta">${escapeHtml(formatTokens(count))} · ${share.toFixed(1)}% · 命中 ${hitRate.toFixed(1)}%</span>
        </div>
        <div class="model-bar" title="${escapeHtml(name)} 占比 ${share.toFixed(1)}%"><span style="width:${share.toFixed(2)}%"></span></div>
        <div class="model-foot">
          <span>${escapeHtml(formatInt(count))} tokens</span>
          <span>${escapeHtml(formatInt(model.calls))} 次调用</span>
        </div>
      </div>
    `;
  }).join('');
  return `
    <section class="panel">
      <div class="section-head"><h2>模型分布</h2><span class="section-note">Top Models · ${sorted.length} 个</span></div>
      <div class="models">${rows}</div>
    </section>
  `;
}

function renderMilestonesHtml(milestones) {
  const unlockedCount = milestones.filter((m) => m.unlocked).length;
  const cards = milestones.map((milestone) => {
    const tier = TIERS.has(milestone.tier) ? milestone.tier : 'bronze';
    const pct = Math.max(0, Math.min(100, toNonNeg(milestone.progressPct)));
    return `
      <article class="milestone tier-${tier} ${milestone.unlocked ? 'unlocked' : 'locked'}">
        <div class="milestone-top">
          ${renderEmblemSvg(tier, milestone.unlocked)}
          <div class="milestone-copy">
            <div class="milestone-title">${escapeHtml(milestone.title)}</div>
            <div class="milestone-subtitle">${escapeHtml(milestone.subtitle)}</div>
          </div>
        </div>
        <div class="milestone-metric">${escapeHtml(milestone.metricText)}</div>
        <div class="milestone-progress" aria-hidden="true"><span style="width:${pct.toFixed(1)}%"></span></div>
      </article>
    `;
  }).join('');
  return `
    <section class="panel">
      <div class="section-head">
        <h2>里程碑</h2>
        <span class="section-note">已解锁 ${unlockedCount} / ${milestones.length}</span>
      </div>
      <div class="milestone-grid">${cards}</div>
    </section>
  `;
}

const REPORT_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  min-height: 100vh;
  background-color: var(--bg);
  background-image: radial-gradient(900px 420px at 50% -12%, var(--hero-glow), transparent 70%);
  background-repeat: no-repeat;
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}
body.theme-obsidian {
  --bg: #0a0e16;
  --hero-glow: rgba(110, 168, 254, 0.20);
  --surface: rgba(20, 27, 40, 0.86);
  --surface-2: rgba(27, 36, 52, 0.92);
  --border: rgba(148, 163, 184, 0.18);
  --text: #e8eef7;
  --muted: #93a4bb;
  --faint: #64748b;
  --accent: #6ea8fe;
  --accent-2: #a78bfa;
  --success: #34d399;
  --track: rgba(148, 163, 184, 0.16);
  --seg-uncached: #64748b;
  --seg-cache: #34d399;
  --seg-output: #6ea8fe;
  --seg-write: #fbbf24;
  --seg-hit: #a78bfa;
  --heat-0: rgba(148, 163, 184, 0.14);
  --heat-1: #134e4a;
  --heat-2: #0f766e;
  --heat-3: #14b8a6;
  --heat-4: #5eead4;
  --tier-bronze: #d97706;
  --tier-silver: #94a3b8;
  --tier-gold: #fbbf24;
  --tier-diamond: #38bdf8;
  --tier-mythic: #c084fc;
  --shadow: 0 18px 50px rgba(0, 0, 0, 0.35);
}
body.theme-eye-care {
  --bg: #e9f0e2;
  --hero-glow: rgba(63, 125, 91, 0.14);
  --surface: rgba(250, 252, 246, 0.94);
  --surface-2: rgba(238, 245, 230, 0.96);
  --border: rgba(74, 103, 80, 0.18);
  --text: #223428;
  --muted: #5c7461;
  --faint: #8aa08e;
  --accent: #2f7d5b;
  --accent-2: #6b7f2a;
  --success: #1f8a5b;
  --track: rgba(74, 103, 80, 0.14);
  --seg-uncached: #8aa08e;
  --seg-cache: #2f9d6f;
  --seg-output: #3b82a0;
  --seg-write: #c08a1e;
  --seg-hit: #6b7f2a;
  --heat-0: rgba(74, 103, 80, 0.12);
  --heat-1: #b7d7c2;
  --heat-2: #7fbf9a;
  --heat-3: #439a72;
  --heat-4: #1f6e4d;
  --tier-bronze: #a85b0a;
  --tier-silver: #5f7480;
  --tier-gold: #b8860b;
  --tier-diamond: #2473a8;
  --tier-mythic: #7c3aed;
  --shadow: 0 16px 40px rgba(47, 72, 52, 0.12);
}
body.theme-light {
  --bg: #f4f6fb;
  --hero-glow: rgba(37, 99, 235, 0.10);
  --surface: #ffffff;
  --surface-2: #f7f9fd;
  --border: #e2e8f0;
  --text: #172033;
  --muted: #64748b;
  --faint: #94a3b8;
  --accent: #2563eb;
  --accent-2: #7c3aed;
  --success: #059669;
  --track: #e8eef7;
  --seg-uncached: #94a3b8;
  --seg-cache: #10b981;
  --seg-output: #3b82f6;
  --seg-write: #f59e0b;
  --seg-hit: #7c3aed;
  --heat-0: #edf1f7;
  --heat-1: #cfe3ff;
  --heat-2: #93c0ff;
  --heat-3: #4d90f5;
  --heat-4: #1d4ed8;
  --tier-bronze: #b45309;
  --tier-silver: #64748b;
  --tier-gold: #d97706;
  --tier-diamond: #0284c7;
  --tier-mythic: #7c3aed;
  --shadow: 0 14px 40px rgba(15, 23, 42, 0.08);
}
.report { max-width: 980px; margin: 0 auto; padding: 34px 20px 52px; }
.hero {
  position: relative;
  overflow: hidden;
  padding: 26px 26px 24px;
  border: 1px solid var(--border);
  border-radius: 22px;
  background: linear-gradient(145deg, var(--surface), var(--surface-2));
  box-shadow: var(--shadow);
}
.hero::after {
  content: "";
  position: absolute;
  right: -70px;
  top: -90px;
  width: 280px;
  height: 280px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--hero-glow), transparent 68%);
  pointer-events: none;
}
.hero-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.brand-badge, .estimate-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--muted);
  font-size: 11px;
  letter-spacing: 0.04em;
}
.brand-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 10px var(--accent); }
.estimate-badge { color: var(--accent-2); }
.hero-label { margin-top: 22px; color: var(--muted); font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; }
.hero-total {
  margin-top: 4px;
  font-size: clamp(44px, 9vw, 74px);
  line-height: 1.05;
  font-weight: 750;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
.hero-exact { margin-top: 6px; color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.hero-meta { display: flex; flex-wrap: wrap; gap: 10px 26px; margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border); }
.meta-item { display: flex; flex-direction: column; gap: 2px; min-width: 96px; }
.meta-label { color: var(--faint); font-size: 11px; }
.meta-value { color: var(--text); font-size: 13px; font-weight: 600; word-break: break-word; }
.periods { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 16px; }
.period-card, .panel {
  border: 1px solid var(--border);
  background: var(--surface);
  box-shadow: var(--shadow);
}
.period-card { padding: 14px 15px; border-radius: 14px; }
.period-label { color: var(--muted); font-size: 12px; }
.period-value { margin-top: 3px; font-size: 24px; line-height: 1.15; font-weight: 700; font-variant-numeric: tabular-nums; }
.period-exact { margin-top: 3px; color: var(--faint); font-size: 11px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.panel { margin-top: 16px; padding: 18px 20px; border-radius: 16px; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.section-head h2 { margin: 0; font-size: 15px; font-weight: 700; letter-spacing: 0.01em; }
.section-note { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.cost-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.cost-card { padding: 13px 14px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface-2); }
.cost-label { color: var(--muted); font-size: 12px; }
.cost-value { margin-top: 4px; font-size: 21px; font-weight: 700; font-variant-numeric: tabular-nums; }
.cost-cny { color: var(--muted); font-size: 14px; font-weight: 500; }
.disclaimer { margin: 12px 0 0; color: var(--faint); font-size: 11px; }
.cache-bar-wrap { border-radius: 8px; overflow: hidden; background: var(--track); }
.cache-bar { display: block; width: 100%; height: 28px; }
.seg-track { fill: var(--track); }
.seg-uncached { fill: var(--seg-uncached); }
.seg-cache { fill: var(--seg-cache); }
.seg-output { fill: var(--seg-output); }
.seg-write { fill: var(--seg-write); }
.legend { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 12px; }
.legend-item { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.legend-dot { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
.legend-dot.seg-uncached { background: var(--seg-uncached); }
.legend-dot.seg-cache { background: var(--seg-cache); }
.legend-dot.seg-output { background: var(--seg-output); }
.legend-dot.seg-write { background: var(--seg-write); }
.legend-dot.seg-hit { background: var(--seg-hit); }
.legend-value { color: var(--text); font-weight: 600; }
.legend-hit { padding-left: 8px; border-left: 1px solid var(--border); }
.heatmap-wrap { overflow-x: auto; padding-bottom: 2px; }
.heatmap { display: block; width: 100%; min-width: 520px; height: auto; }
.heat-cell { stroke: var(--surface); stroke-width: 1; }
.heat-cell.heat-0 { fill: var(--heat-0); }
.heat-cell.heat-1 { fill: var(--heat-1); }
.heat-cell.heat-2 { fill: var(--heat-2); }
.heat-cell.heat-3 { fill: var(--heat-3); }
.heat-cell.heat-4 { fill: var(--heat-4); }
.heatmap-legend { display: flex; align-items: center; gap: 5px; margin-top: 8px; color: var(--faint); font-size: 11px; }
.heat-swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
.heat-swatch.heat-0 { background: var(--heat-0); }
.heat-swatch.heat-1 { background: var(--heat-1); }
.heat-swatch.heat-2 { background: var(--heat-2); }
.heat-swatch.heat-3 { background: var(--heat-3); }
.heat-swatch.heat-4 { background: var(--heat-4); }
.models { display: flex; flex-direction: column; gap: 13px; }
.model-row { display: flex; flex-direction: column; gap: 5px; }
.model-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.model-name { font-size: 13px; font-weight: 650; overflow-wrap: anywhere; }
.model-meta { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.model-bar { height: 7px; border-radius: 999px; background: var(--track); overflow: hidden; }
.model-bar span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--accent-2), var(--accent)); }
.model-foot { display: flex; justify-content: space-between; gap: 10px; color: var(--faint); font-size: 11px; font-variant-numeric: tabular-nums; }
.milestone-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.milestone { padding: 13px 14px; border: 1px solid var(--border); border-radius: 13px; background: var(--surface-2); --emblem-color: var(--tier-bronze); }
.milestone.tier-bronze { --emblem-color: var(--tier-bronze); }
.milestone.tier-silver { --emblem-color: var(--tier-silver); }
.milestone.tier-gold { --emblem-color: var(--tier-gold); }
.milestone.tier-diamond { --emblem-color: var(--tier-diamond); }
.milestone.tier-mythic { --emblem-color: var(--tier-mythic); }
.milestone.locked { --emblem-color: var(--faint); opacity: 0.78; }
.milestone-top { display: flex; align-items: center; gap: 10px; }
.emblem { width: 42px; height: 42px; flex: 0 0 42px; }
.emblem-outer { fill: var(--emblem-color); fill-opacity: 0.16; stroke: var(--emblem-color); stroke-width: 1.5; }
.emblem-frame { fill: none; stroke: var(--emblem-color); stroke-opacity: 0.5; stroke-width: 1; }
.emblem-inner { fill: var(--emblem-color); }
.emblem-core { fill: var(--surface-2); }
.emblem-lock rect { fill: var(--muted); }
.emblem-lock path { stroke: var(--muted); }
.milestone-copy { min-width: 0; }
.milestone-title { font-size: 13px; font-weight: 700; overflow-wrap: anywhere; }
.milestone-subtitle { margin-top: 1px; color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.milestone-metric { margin-top: 9px; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.milestone-progress { height: 5px; margin-top: 8px; border-radius: 999px; background: var(--track); overflow: hidden; }
.milestone-progress span { display: block; height: 100%; border-radius: inherit; background: var(--emblem-color); }
.empty { margin: 0; color: var(--muted); font-size: 13px; }
.privacy { margin-top: 16px; padding: 15px 18px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); color: var(--muted); font-size: 12px; }
.privacy p { margin: 0; }
.privacy p + p { margin-top: 5px; }
.privacy strong { color: var(--text); }
.footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 18px; padding: 0 4px; color: var(--faint); font-size: 12px; }
.footer a { color: var(--accent); text-decoration: none; }
.footer a:hover { text-decoration: underline; }
@media (max-width: 720px) {
  .report { padding: 22px 14px 38px; }
  .hero { padding: 20px; }
  .periods { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cost-grid { grid-template-columns: 1fr; }
  .panel { padding: 16px; }
}
@media print {
  body, body.theme-obsidian, body.theme-eye-care, body.theme-light {
    --bg: #ffffff;
    --surface: #ffffff;
    --surface-2: #ffffff;
    --border: #d8dee8;
    --text: #111827;
    --muted: #4b5563;
    --faint: #6b7280;
    --track: #e5e7eb;
    --shadow: none;
    background-image: none;
  }
  .report { max-width: none; padding: 0; }
  .hero, .panel, .period-card, .privacy { box-shadow: none; }
  .hero, .panel, .period-card, .privacy, .milestone, .model-row { break-inside: avoid; }
  .footer a { color: #111827; text-decoration: underline; }
}
`;

function renderUsageReportHtml(data, options) {
  const opts = resolveReportOptions(options, true);
  const summary = extractSummary(data);
  const cost = resolveCost(summary, opts);
  const milestones = computeMilestonesFromSummary(summary);
  const accountDisplay = accountDisplayOf(summary, opts.redactAccount);
  const coverage = coverageTextOf(summary);
  const privacyExtra = opts.redactAccount
    ? '账号信息已脱敏。'
    : '账号信息未脱敏，公开分享前建议开启脱敏。';

  const metaItems = [
    { label: '覆盖区间', value: coverage },
    { label: '活跃天数', value: `${formatInt(summary.activeDays)} 天` },
    { label: '账号', value: accountDisplay },
  ];
  if (summary.uniqueCalls > 0) {
    metaItems.push({ label: '唯一调用', value: `${formatInt(summary.uniqueCalls)} 次` });
  }
  if (summary.duplicateRefs > 0) {
    metaItems.push({ label: '重复引用', value: `${formatInt(summary.duplicateRefs)} 条` });
  }
  const metaHtml = metaItems.map((item) => `
    <div class="meta-item">
      <span class="meta-label">${escapeHtml(item.label)}</span>
      <span class="meta-value">${escapeHtml(item.value)}</span>
    </div>
  `).join('');

  const footerHtml = opts.brandFooter === false
    ? ''
    : `
      <footer class="footer">
        <span>${escapeHtml(footerLabelOf(opts.brandFooter))}</span>
        <a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">GitHub · Ghost64847/WorkDaddy</a>
      </footer>
    `;

  const costNoteHtml = opts.includeCost
    ? '<p>金额为参考估算，非实际账单。</p>'
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="WorkDaddy">
<title>${escapeHtml(opts.title)}</title>
<style>${REPORT_CSS}</style>
</head>
<body class="theme-${opts.theme}">
<main class="report">
  <header class="hero">
    <div class="hero-top">
      <span class="brand-badge"><span class="brand-dot"></span>WorkDaddy 用量报告</span>
      ${opts.includeCost ? '<span class="estimate-badge">参考估值</span>' : ''}
    </div>
    <div class="hero-label">累计处理 Tokens</div>
    <div class="hero-total">${escapeHtml(formatTokens(summary.allTime))}</div>
    <div class="hero-exact">${escapeHtml(formatInt(summary.allTime))} tokens</div>
    <div class="hero-meta">${metaHtml}</div>
  </header>
  ${renderPeriodsHtml(summary)}
  ${renderCostHtml(cost, opts.includeCost)}
  ${renderCacheHtml(summary.tokens)}
  ${renderHeatmapHtml(summary)}
  ${renderModelsHtml(summary.models)}
  ${renderMilestonesHtml(milestones)}
  <section class="privacy">
    <p><strong>隐私说明</strong> ${PRIVACY_TEXT}。${escapeHtml(privacyExtra)}</p>
    ${costNoteHtml}
  </section>
  ${footerHtml}
</main>
</body>
</html>
`;
}

module.exports = {
  computeMilestones,
  renderUsageReportMarkdown,
  renderUsageReportHtml,
};
