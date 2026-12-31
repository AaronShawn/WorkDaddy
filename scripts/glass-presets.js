'use strict';

/**
 * 独立毛玻璃样式层（与基础主题解耦）。
 * 预设参数对齐 dsh-wallpaper-engine 的 lib/glass-presets/*.json：
 * glassColor（釉色）、glassAlpha（釉浓度）、scrim（背景蒙版）、glassScheme（明暗）、textShadow。
 * 与 dsh 的区别：WorkBuddy 的模糊度由现有「主区/侧栏毛玻璃」滑块独立控制，
 * 模板不改动用户已调好的模糊设置，只决定玻璃材质与可读性配色。
 */
const GLASS_TEMPLATES = {
  'nebula-dark': {
    id: 'nebula-dark', name: '暗夜星云',
    glassColor: '#0a0a0a', glassAlpha: 66,
    scrimColor: '#000000', scrimOpacity: 0.27,
    scheme: 'dark', textShadow: true,
  },
  'frosted-white': {
    id: 'frosted-white', name: '极简白',
    glassColor: '#ffffff', glassAlpha: 45,
    scrimColor: '#000000', scrimOpacity: 0.25,
    scheme: 'dark', textShadow: true,
  },
  'purple-mood': {
    id: 'purple-mood', name: '紫色心情',
    glassColor: '#533b78', glassAlpha: 80,
    scrimColor: '#1a0f2e', scrimOpacity: 0.5,
    scheme: 'dark', textShadow: false,
  },
  'mint-morning': {
    id: 'mint-morning', name: '翠色晨纱',
    glassColor: '#1bccb9', glassAlpha: 50,
    scrimColor: '#081c1a', scrimOpacity: 0.35,
    scheme: 'dark', textShadow: false,
  },
  'light-wallpaper': {
    id: 'light-wallpaper', name: '浅色壁纸专用',
    glassColor: '#fffdf8', glassAlpha: 60,
    scrimColor: '#ffffff', scrimOpacity: 0,
    scheme: 'light', textShadow: false,
  },
};

/**
 * dsh 的 glassColor 按宿主明暗分色（{light, dark}）、glassScheme 可跟随宿主。
 * 这里按 WorkBuddy 基础主题派生釉色与蒙版色：浅色/护眼绿不再压黑蒙版，
 * 深色/OLED/赛博紫各自沿用底色系；用户手动选择模板或自定义色时仍以手动值为准。
 */
const BASE_THEME_GLASS = Object.freeze({
  'default': { glassColor: '#fffdf8', glassAlpha: 60, scrimColor: '#ffffff', scrimOpacity: 0.45, scheme: 'light', textShadow: false },
  'eye-care': { glassColor: '#e6f0e2', glassAlpha: 62, scrimColor: '#eef5eb', scrimOpacity: 0.45, scheme: 'light', textShadow: false },
  'dark': { glassColor: '#0a0a0a', glassAlpha: 66, scrimColor: '#000000', scrimOpacity: 0.27, scheme: 'dark', textShadow: true },
  'oled-dark': { glassColor: '#000000', glassAlpha: 68, scrimColor: '#000000', scrimOpacity: 0.27, scheme: 'dark', textShadow: true },
  'cyber-purple': { glassColor: '#221438', glassAlpha: 68, scrimColor: '#140a26', scrimOpacity: 0.27, scheme: 'dark', textShadow: true },
  'nebula': { glassColor: '#0a0a0a', glassAlpha: 66, scrimColor: '#000000', scrimOpacity: 0.27, scheme: 'dark', textShadow: true },
});

const DEFAULT_GLASS_STYLE = Object.freeze({
  // 默认不开启独立毛玻璃：仅旧 nebula 主题迁移时写入 enabled=true，避免从未使用
  // 毛玻璃的用户升级后突然出现壁纸与玻璃效果（低负载模式下也无法关闭的问题）。
  enabled: false,
  template: 'auto',
  glassColor: '#0a0a0a',
  glassAlpha: 66,
  scrimColor: '#000000',
  scrimOpacity: 0.27,
  scheme: 'dark',
  textShadow: true,
  wallpaper: null,
  video: null,
});

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeHex(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const s = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function resolveTemplateId(template) {
  if (GLASS_TEMPLATES[template]) return template;
  return template === 'custom' || template === 'auto' ? template : 'auto';
}

function normalizeGlassStyle(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const template = resolveTemplateId(src.template);
  const preset = GLASS_TEMPLATES[template] || GLASS_TEMPLATES['nebula-dark'];
  const scheme = src.scheme === 'light' || src.scheme === 'dark' ? src.scheme : preset.scheme;
  return {
    enabled: src.enabled !== false,
    template,
    glassColor: normalizeHex(src.glassColor, preset.glassColor),
    glassAlpha: Math.round(clamp(src.glassAlpha, 0, 100, preset.glassAlpha)),
    scrimColor: normalizeHex(src.scrimColor, preset.scrimColor),
    scrimOpacity: clamp(src.scrimOpacity, 0, 1, preset.scrimOpacity),
    scheme,
    textShadow: src.textShadow === undefined ? preset.textShadow : src.textShadow === true,
    wallpaper: typeof src.wallpaper === 'string' && src.wallpaper ? src.wallpaper : null,
    video: typeof src.video === 'string' && src.video ? src.video : null,
  };
}

function styleFromTemplate(templateId, base) {
  if (templateId === 'auto') return normalizeGlassStyle({ ...(base || DEFAULT_GLASS_STYLE), template: 'auto' });
  const preset = GLASS_TEMPLATES[templateId];
  if (!preset) return null;
  return normalizeGlassStyle({
    ...(base || DEFAULT_GLASS_STYLE),
    template: preset.id,
    glassColor: preset.glassColor,
    glassAlpha: preset.glassAlpha,
    scrimColor: preset.scrimColor,
    scrimOpacity: preset.scrimOpacity,
    scheme: preset.scheme,
    textShadow: preset.textShadow,
  });
}

function readGlassStyle(dataDir, fs, path) {
  const file = path.join(dataDir, 'glass-style.json');
  try {
    if (fs.existsSync(file)) return normalizeGlassStyle(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (_) {}
  // 旧安装已有 mask.json：沿用用户调好的蒙版浓度，避免启用独立玻璃时突变。
  const style = normalizeGlassStyle(DEFAULT_GLASS_STYLE);
  try {
    const maskFile = path.join(dataDir, 'mask.json');
    if (fs.existsSync(maskFile)) {
      const v = parseFloat(JSON.parse(fs.readFileSync(maskFile, 'utf8')).opacity);
      if (Number.isFinite(v)) style.scrimOpacity = clamp(v, 0, 1, style.scrimOpacity);
    }
  } catch (_) {}
  return style;
}

function writeGlassStyle(dataDir, patch, fs, path) {
  const file = path.join(dataDir, 'glass-style.json');
  const current = readGlassStyle(dataDir, fs, path);
  const next = normalizeGlassStyle({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) });
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  // 同步 mask.json，让旧的 /api/mask 与主题页滑块继续可用。
  try {
    fs.writeFileSync(path.join(dataDir, 'mask.json'), JSON.stringify({ opacity: next.scrimOpacity }, null, 2));
  } catch (_) {}
  return next;
}

/** 按基础主题派生实际生效的玻璃样式（auto 模式跟随基础主题，手动模板/自定义色不覆盖）。 */
function effectiveGlassStyle(style, baseThemeId) {
  const s = normalizeGlassStyle(style);
  const derived = BASE_THEME_GLASS[baseThemeId] || BASE_THEME_GLASS.dark;
  // 釉色与蒙版色锁定为基础主题色，用户只能调浓度/明暗等参数，不能改颜色。
  const auto = s.template === 'auto';
  return normalizeGlassStyle({
    ...s,
    glassColor: derived.glassColor,
    glassAlpha: auto ? derived.glassAlpha : s.glassAlpha,
    scrimColor: derived.scrimColor,
    scrimOpacity: auto && s.scrimOpacity === DEFAULT_GLASS_STYLE.scrimOpacity ? derived.scrimOpacity : s.scrimOpacity,
    // 文字明暗与阴影始终跟随基础主题，避免旧模板残留导致浅色下仍套黑色阴影
    scheme: derived.scheme,
    textShadow: derived.textShadow,
  });
}

/** 玻璃材质令牌：所有组件玻璃底色都引用 --wbs-glass-*，由模板色与釉浓度统一派生。 */
function glassTokensCss(style) {
  const s = normalizeGlassStyle(style);
  const pct = (factor, cap) => Math.min(cap, Math.round(s.glassAlpha * factor));
  const isLight = s.scheme === 'light';
  const ink = isLight ? '#221e28' : '#f2f2f4';
  const inkSecondary = isLight ? 'rgba(34,30,40,.72)' : 'rgba(242,242,244,.72)';
  const hi = isLight ? 'rgba(0,0,0,.08)' : 'rgba(255,255,255,.10)';
  const border = isLight ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.10)';
  const surface = isLight ? 'color-mix(in srgb,#000000 5%,transparent)' : 'color-mix(in srgb,#ffffff 9%,transparent)';
  const surfaceHover = isLight ? 'color-mix(in srgb,#000000 9%,transparent)' : 'color-mix(in srgb,#ffffff 15%,transparent)';
  const groupSurface = isLight ? 'color-mix(in srgb,#000000 2%,transparent)' : 'color-mix(in srgb,#ffffff 4%,transparent)';
  const shadow = isLight ? '0 1px 2px rgba(255,255,255,.75)' : '0 1px 2px rgba(0,0,0,.65),0 0 6px rgba(0,0,0,.3)';
  return [
    '--wbs-glass-base:' + s.glassColor + ';',
    '--wbs-glass-sidebar:color-mix(in srgb,var(--wbs-glass-base) ' + pct(1, 100) + '%,transparent);',
    '--wbs-glass-reading:color-mix(in srgb,var(--wbs-glass-base) ' + pct(0.89, 100) + '%,transparent);',
    '--wbs-glass-card:color-mix(in srgb,var(--wbs-glass-base) ' + pct(0.94, 100) + '%,transparent);',
    '--wbs-glass-popover:color-mix(in srgb,var(--wbs-glass-base) ' + pct(1.09, 100) + '%,transparent);',
    '--wbs-glass-hi:' + hi + ';',
    '--wbs-glass-border:' + border + ';',
    '--wbs-glass-ink:' + ink + ';',
    '--wbs-glass-ink-secondary:' + inkSecondary + ';',
    '--wbs-glass-shadow:' + shadow + ';',
    '--wbs-glass-scrim:rgba(' + parseInt(s.scrimColor.slice(1, 3), 16) + ',' +
      parseInt(s.scrimColor.slice(3, 5), 16) + ',' + parseInt(s.scrimColor.slice(5, 7), 16) + ',' + s.scrimOpacity + ');',
    '--wbs-sess-surface:' + surface + ';',
    '--wbs-sess-surface-hover:' + surfaceHover + ';',
    '--wbs-sess-group-surface:' + groupSurface + ';',
  ].join('');
}

/** 背景蒙版：把固定黑色 rgba(0,0,0,mask) 改为跟随模板蒙版色。 */
function scrimGradient(style) {
  const s = normalizeGlassStyle(style);
  const rgb = [
    parseInt(s.scrimColor.slice(1, 3), 16),
    parseInt(s.scrimColor.slice(3, 5), 16),
    parseInt(s.scrimColor.slice(5, 7), 16),
  ].join(',');
  const layer = 'rgba(' + rgb + ',' + s.scrimOpacity + ')';
  return 'linear-gradient(' + layer + ',' + layer + ')';
}

module.exports = {
  GLASS_TEMPLATES,
  BASE_THEME_GLASS,
  DEFAULT_GLASS_STYLE,
  normalizeGlassStyle,
  styleFromTemplate,
  effectiveGlassStyle,
  readGlassStyle,
  writeGlassStyle,
  glassTokensCss,
  scrimGradient,
};
