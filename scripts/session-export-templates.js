'use strict';

const EXPORT_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'obsidian-editorial',
    name: '曜石刊物',
    nameEn: 'Obsidian Editorial',
    tagline: '深邃曜石纸面、香槟金细线与杂志刊头，像一期值得收藏的工程特刊。',
    palette: Object.freeze({ bg: '#0f1117', surface: '#171a23', text: '#e6e9f2', accent: '#d4af6a' }),
    previewOrder: 1,
  }),
  Object.freeze({
    id: 'matcha-parchment',
    name: '护眼手账',
    nameEn: 'Matcha Parchment',
    tagline: '抹茶纸纹与苔藓墨迹，延续 WorkDaddy 标志性护眼绿的长文阅读节奏。',
    palette: Object.freeze({ bg: '#f4f7ef', surface: '#fbfdf8', text: '#2b3a26', accent: '#3b6d11' }),
    previewOrder: 2,
  }),
  Object.freeze({
    id: 'aurora-glass',
    name: '极光玻璃',
    nameEn: 'Aurora Glass',
    tagline: '靛蓝夜幕上的极光色晕与磨砂玻璃卡片，为开发者作品展示而生。',
    palette: Object.freeze({ bg: '#0d1021', surface: '#1b2038', text: '#eef1ff', accent: '#5eead4' }),
    previewOrder: 3,
  }),
  Object.freeze({
    id: 'swiss-minimal',
    name: '瑞士极简',
    nameEn: 'Swiss Minimal',
    tagline: '严格网格、左侧序号栏与单一信号绿，出版级排版与极致打印表现。',
    palette: Object.freeze({ bg: '#ffffff', surface: '#ffffff', text: '#111111', accent: '#16a34a' }),
    previewOrder: 4,
  }),
]);

const PRINT_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'clean-print',
    name: '简约印刷',
    nameEn: 'Clean Print',
    tagline: '纯白纸面、清晰墨色与细窄祖母绿强调线，为黑白或彩色打印节省每一滴墨水。',
    palette: Object.freeze({ bg: '#ffffff', surface: '#ffffff', text: '#111827', accent: '#16a34a' }),
    previewOrder: 1,
  }),
  Object.freeze({
    id: 'matcha-print',
    name: '护眼手账打印版',
    nameEn: 'Matcha Print',
    tagline: '保留抹茶手账的柔和绿意与纸面留白，在白纸上清爽呈现代码、引用与标题。',
    palette: Object.freeze({ bg: '#ffffff', surface: '#ffffff', text: '#25331f', accent: '#3b6d11' }),
    previewOrder: 2,
  }),
  Object.freeze({
    id: 'academic',
    name: '学术留白',
    nameEn: 'Academic Serif',
    tagline: '经典衬线字体、单色细线与规范题头表格，适合论文附录与正式档案。',
    palette: Object.freeze({ bg: '#ffffff', surface: '#ffffff', text: '#111111', accent: '#222222' }),
    previewOrder: 3,
  }),
]);

const FALLBACK_TEMPLATE_ID = 'matcha-print';

function getTemplateMeta(templateId) {
  const all = [...EXPORT_TEMPLATES, ...PRINT_TEMPLATES];
  const found = all.find((item) => item.id === templateId)
    || all.find((item) => item.id === FALLBACK_TEMPLATE_ID)
    || EXPORT_TEMPLATES[0];
  return {
    id: found.id,
    name: found.name,
    nameEn: found.nameEn,
    tagline: found.tagline,
    palette: { ...found.palette },
    previewOrder: found.previewOrder,
  };
}

const BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body.wd-export {
  margin: 0;
  background: var(--wd-bg);
  color: var(--wd-text);
  font-family: var(--wd-font-sans);
  font-size: var(--wd-body-size, 14px);
  line-height: var(--wd-line-height, 1.75);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  position: relative;
}
a { color: var(--wd-accent); text-decoration-thickness: 1px; text-underline-offset: 3px; }
a:hover { opacity: 0.8; }
button { font: inherit; cursor: pointer; }
.wd-masthead, .wd-sheet, .wd-colophon { position: relative; z-index: 1; }
.wd-masthead, .wd-sheet { max-width: var(--wd-max-width, 960px); margin: 0 auto; padding-left: 32px; padding-right: 32px; }
.wd-masthead { padding-top: 36px; display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap; }
.wd-brand-lockup { display: flex; align-items: center; gap: 12px; min-width: 0; }
.wd-brand-mark { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; }
.wd-brand-name { font-weight: 700; letter-spacing: 0.02em; font-size: 15px; line-height: 1.2; }
.wd-brand-kicker { font-family: var(--wd-font-mono); font-size: 10.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--wd-muted); margin-top: 4px; }
.wd-issue { font-family: var(--wd-font-mono); font-size: 11px; letter-spacing: 0.08em; color: var(--wd-muted); text-align: right; }
.wd-hero { margin-top: 34px; }
.wd-eyebrow { margin: 0 0 12px; font-family: var(--wd-font-mono); font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--wd-accent); }
.wd-title { margin: 0; font-size: var(--wd-title-size, 32px); line-height: 1.25; letter-spacing: var(--wd-title-tracking, -0.015em); font-weight: var(--wd-title-weight, 700); overflow-wrap: anywhere; }
.wd-tagline { margin: 12px 0 0; color: var(--wd-muted); font-size: 13px; max-width: 68ch; }
.wd-meta-strip { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 22px; font-family: var(--wd-font-mono); font-size: 11.5px; color: var(--wd-muted); }
.wd-meta-item { display: inline-flex; align-items: baseline; gap: 6px; min-width: 0; overflow-wrap: anywhere; }
.wd-meta-key { opacity: 0.72; text-transform: uppercase; font-size: 10px; letter-spacing: 0.08em; }
.wd-meta-val { color: var(--wd-text); }
.wd-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 26px; }
.wd-stat { min-width: 0; padding: 14px 16px; background: var(--wd-surface); border: 1px solid var(--wd-border); border-radius: var(--wd-radius-sm, 10px); }
.wd-stat-label { display: block; font-size: 11px; letter-spacing: 0.06em; color: var(--wd-muted); }
.wd-stat-value { display: block; margin-top: 4px; font-family: var(--wd-font-mono); font-size: 20px; font-weight: 600; color: var(--wd-text); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.wd-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 28px 0 18px; padding: 10px 0; }
.wd-btn { border: 1px solid var(--wd-border-strong); background: var(--wd-surface); color: var(--wd-text); border-radius: var(--wd-radius-xs, 8px); padding: 6px 13px; font-size: 12px; line-height: 1.4; transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease; }
.wd-btn:hover { border-color: var(--wd-accent); color: var(--wd-accent); }
.wd-btn:focus-visible, .wd-copy-btn:focus-visible, summary:focus-visible { outline: 2px solid var(--wd-accent); outline-offset: 2px; }
.wd-turns { display: flex; flex-direction: column; gap: var(--wd-turn-gap, 24px); padding-bottom: 32px; }
.wd-turn { display: grid; grid-template-columns: var(--wd-gutter-width, 56px) minmax(0, 1fr); gap: 18px; align-items: start; scroll-margin-top: 24px; }
.wd-turn-gutter { padding-top: 18px; text-align: right; user-select: none; }
.wd-turn-index { display: block; font-family: var(--wd-font-index, var(--wd-font-mono)); font-size: 18px; font-weight: 600; color: var(--wd-index-color, var(--wd-accent)); font-variant-numeric: tabular-nums; line-height: 1.2; }
.wd-turn-gutter-role { display: block; margin-top: 5px; font-family: var(--wd-font-mono); font-size: 9px; letter-spacing: 0.12em; color: var(--wd-muted); text-transform: uppercase; }
.wd-turn-body { min-width: 0; background: var(--wd-surface); border: 1px solid var(--wd-border); border-radius: var(--wd-radius, 14px); padding: var(--wd-card-pad, 24px 28px); box-shadow: var(--wd-card-shadow, none); position: relative; }
.wd-role-user .wd-turn-body { background: var(--wd-user-surface, var(--wd-surface)); border-color: var(--wd-user-border, var(--wd-border)); }
.wd-turn-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-bottom: 14px; }
.wd-role-badge { display: inline-flex; align-items: center; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; padding: 3px 10px; border-radius: 999px; background: var(--wd-badge-bg); color: var(--wd-badge-fg, var(--wd-accent)); }
.wd-role-assistant .wd-role-badge { background: var(--wd-accent-soft); color: var(--wd-accent); }
.wd-turn-time, .wd-turn-model { font-family: var(--wd-font-mono); font-size: 11px; color: var(--wd-muted); overflow-wrap: anywhere; }
.wd-turn-head-spacer { flex: 1 1 auto; }
.wd-prose { font-size: var(--wd-body-size, 14px); line-height: var(--wd-line-height, 1.75); overflow-wrap: anywhere; }
.wd-prose > :first-child { margin-top: 0; }
.wd-prose > :last-child { margin-bottom: 0; }
.wd-prose p { margin: 0 0 12px; }
.wd-prose h2, .wd-prose h3, .wd-prose h4, .wd-prose h5, .wd-prose h6 { margin: 22px 0 10px; line-height: 1.35; font-weight: 700; color: var(--wd-text); letter-spacing: -0.01em; }
.wd-prose h2 { font-size: 20px; }
.wd-prose h3 { font-size: 17px; }
.wd-prose h4 { font-size: 15px; }
.wd-prose ul, .wd-prose ol { margin: 0 0 14px; padding-left: 24px; }
.wd-prose li { margin: 4px 0; }
.wd-prose li::marker { color: var(--wd-accent); }
.wd-prose blockquote { margin: 16px 0; padding: 10px 16px; border-left: 3px solid var(--wd-accent); background: var(--wd-quote-bg); color: var(--wd-quote-fg, var(--wd-text)); border-radius: 0 var(--wd-radius-xs, 8px) var(--wd-radius-xs, 8px) 0; }
.wd-prose blockquote p:last-child { margin-bottom: 0; }
.wd-prose code { font-family: var(--wd-font-mono); font-size: 0.88em; background: var(--wd-inline-code-bg); color: var(--wd-inline-code-fg, var(--wd-text)); padding: 2px 5px; border-radius: 5px; border: 1px solid var(--wd-border); }
.wd-prose pre code { background: transparent; border: 0; padding: 0; border-radius: 0; font-size: inherit; color: inherit; }
.wd-prose hr { border: 0; border-top: 1px solid var(--wd-border); margin: 20px 0; }
.wd-code { margin: 14px 0 16px; border: 1px solid var(--wd-code-border); border-radius: var(--wd-radius-xs, 9px); overflow: hidden; background: var(--wd-code-bg); }
.wd-code-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 12px; background: var(--wd-code-bar-bg); border-bottom: 1px solid var(--wd-code-border); }
.wd-lang { font-family: var(--wd-font-mono); font-size: 10.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--wd-code-muted, var(--wd-muted)); }
.wd-copy-btn { border: 1px solid var(--wd-code-border); background: transparent; color: var(--wd-code-muted, var(--wd-muted)); border-radius: 6px; padding: 2px 9px; font-size: 11px; line-height: 1.5; }
.wd-copy-btn:hover { color: var(--wd-accent); border-color: var(--wd-accent); }
.wd-code pre { margin: 0; padding: 14px 16px; overflow-x: auto; color: var(--wd-code-fg); font-family: var(--wd-font-mono); font-size: 12.5px; line-height: 1.65; tab-size: 2; }
.wd-table-wrap { overflow-x: auto; margin: 14px 0 18px; border: 1px solid var(--wd-border); border-radius: var(--wd-radius-xs, 8px); }
.wd-prose table { width: 100%; border-collapse: collapse; font-size: 13px; }
.wd-prose th, .wd-prose td { padding: 9px 12px; text-align: left; border-bottom: 1px solid var(--wd-border); vertical-align: top; }
.wd-prose th { font-weight: 600; background: var(--wd-quote-bg); color: var(--wd-text); }
.wd-prose tbody tr:last-child td { border-bottom: 0; }
.wd-fold { margin-top: 16px; border: 1px solid var(--wd-border); border-radius: var(--wd-radius-xs, 9px); background: var(--wd-fold-bg); }
.wd-fold > summary { list-style: none; cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 14px; font-size: 12px; font-weight: 600; color: var(--wd-muted); border-radius: inherit; user-select: none; }
.wd-fold > summary::-webkit-details-marker { display: none; }
.wd-fold > summary::before { content: ''; width: 6px; height: 6px; border-right: 1.6px solid currentColor; border-bottom: 1.6px solid currentColor; transform: rotate(-45deg); transition: transform 0.15s ease; flex: 0 0 auto; }
.wd-fold[open] > summary::before { transform: rotate(45deg); }
.wd-fold[open] > summary { border-bottom: 1px solid var(--wd-border); color: var(--wd-text); }
.wd-fold-content { padding: 14px 16px; font-size: 13px; color: var(--wd-thinking-fg, var(--wd-muted)); }
.wd-summary-count { font-family: var(--wd-font-mono); font-size: 11px; color: var(--wd-accent); }
.wd-summary-chips { display: inline-flex; flex-wrap: wrap; gap: 6px; font-weight: 400; }
.wd-tools-list { display: flex; flex-direction: column; gap: 12px; padding: 14px; }
.wd-tool { border: 1px solid var(--wd-border); border-radius: var(--wd-radius-xs, 8px); background: var(--wd-surface); overflow: hidden; }
.wd-tool-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--wd-border); }
.wd-tool-chip { display: inline-flex; align-items: center; gap: 5px; font-family: var(--wd-font-mono); font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 6px; background: var(--wd-accent-soft); color: var(--wd-accent); overflow-wrap: anywhere; }
.wd-tool-status { font-family: var(--wd-font-mono); font-size: 10.5px; color: var(--wd-muted); margin-left: auto; }
.wd-tool-status.is-error { color: var(--wd-danger, #dc2626); }
.wd-tool-section { padding: 8px 12px 10px; }
.wd-tool-label { font-size: 10.5px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--wd-muted); margin: 0 0 5px; font-family: var(--wd-font-mono); }
.wd-tool-pre { margin: 0; padding: 9px 11px; background: var(--wd-code-bg); color: var(--wd-code-fg); border-radius: 6px; font-family: var(--wd-font-mono); font-size: 11.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; overflow-x: auto; max-height: 360px; }
.wd-files { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 16px; }
.wd-files-label { font-size: 11px; color: var(--wd-muted); margin-right: 4px; }
.wd-file-chip { font-family: var(--wd-font-mono); font-size: 11px; padding: 2px 8px; border: 1px solid var(--wd-border); border-radius: 6px; background: var(--wd-surface); color: var(--wd-text); overflow-wrap: anywhere; }
.wd-turn-usage { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 16px; padding-top: 10px; border-top: 1px dashed var(--wd-border); font-family: var(--wd-font-mono); font-size: 10.5px; color: var(--wd-muted); }
.wd-colophon { max-width: var(--wd-max-width, 960px); margin: 0 auto; padding: 26px 32px 52px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; color: var(--wd-muted); font-size: 12px; }
.wd-colophon-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.wd-colophon-title { font-weight: 600; color: var(--wd-text); font-size: 12.5px; }
.wd-colophon-sub { font-size: 11px; margin-top: 2px; }
.wd-colophon-link { font-family: var(--wd-font-mono); font-size: 11px; color: var(--wd-accent); text-decoration: none; border-bottom: 1px solid transparent; overflow-wrap: anywhere; }
.wd-colophon-link:hover { border-bottom-color: currentColor; }
@media (max-width: 760px) {
  .wd-masthead, .wd-sheet, .wd-colophon { padding-left: 16px; padding-right: 16px; }
  .wd-masthead { padding-top: 22px; }
  .wd-issue { text-align: left; }
  .wd-hero { margin-top: 24px; }
  .wd-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .wd-stat { padding: 10px 12px; }
  .wd-stat-value { font-size: 17px; }
  .wd-turn { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  .wd-turn-gutter { display: flex; align-items: baseline; gap: 8px; padding: 0 2px; text-align: left; }
  .wd-turn-gutter-role { margin-top: 0; }
  .wd-turn-body { padding: 18px 16px; }
  .wd-tool-status { margin-left: 0; }
  .wd-colophon { padding-bottom: 32px; }
}
@media print {
  @page { size: A4; margin: 19mm 18mm 20mm; }
  html, body.wd-export { background: #ffffff !important; color: #1a1a1a !important; font-size: 11pt; line-height: 1.6; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body.wd-export::before, body.wd-export::after { display: none !important; content: none !important; }
  .wd-toolbar, .wd-copy-btn, .no-print { display: none !important; }
  .wd-masthead, .wd-sheet, .wd-colophon { max-width: none; padding-left: 0; padding-right: 0; }
  .wd-masthead { padding-top: 0; margin-bottom: 10pt; }
  .wd-hero { margin-top: 6pt; margin-bottom: 12pt; }
  .wd-title { font-size: 20pt; line-height: 1.3; color: #111111 !important; }
  .wd-tagline, .wd-meta-strip, .wd-meta-val, .wd-meta-key, .wd-turn-time, .wd-turn-model, .wd-turn-usage, .wd-colophon, .wd-colophon-sub { color: #444444 !important; }
  .wd-stats { grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 10px; }
  .wd-stat { background: #ffffff !important; border: 1px solid #d4d4d4 !important; box-shadow: none !important; padding: 6px 9px; break-inside: avoid; }
  .wd-stat-value { color: #111111 !important; font-size: 11.5pt; }
  .wd-stat-label { color: #555555 !important; font-size: 8.5pt; }
  .wd-turns { display: block; padding-bottom: 0; }
  .wd-turn { display: block; margin-bottom: 12pt; }
  .wd-turn-gutter { display: flex; align-items: baseline; gap: 6pt; padding: 0 0 3pt 0; text-align: left; break-after: avoid; }
  .wd-turn-index { color: #333333 !important; font-size: 10pt; }
  .wd-turn-gutter-role { color: #666666 !important; margin-top: 0; font-size: 8pt; }
  .wd-turn-body, .wd-role-user .wd-turn-body { background: #ffffff !important; border: 1px solid #d4d4d4 !important; box-shadow: none !important; border-radius: 5px; padding: 10pt 12pt; }
  .wd-turn-head { break-inside: avoid; break-after: avoid; margin-bottom: 8pt; }
  .wd-role-badge { background: #f0f0f0 !important; color: #111111 !important; }
  .wd-prose, .wd-prose p, .wd-prose li, .wd-prose h2, .wd-prose h3, .wd-prose h4 { color: #1a1a1a !important; }
  .wd-prose p, .wd-prose li { orphans: 2; widows: 2; }
  .wd-prose h2 { font-size: 15pt; margin: 14pt 0 5pt; break-after: avoid; }
  .wd-prose h3 { font-size: 13pt; margin: 11pt 0 5pt; break-after: avoid; }
  .wd-prose h4 { font-size: 11.5pt; margin: 8pt 0 4pt; break-after: avoid; }
  .wd-prose code { background: #f5f5f5 !important; color: #111111 !important; border-color: #e5e5e5 !important; }
  .wd-prose blockquote { background: #f7f7f7 !important; color: #222222 !important; border-left-color: #555555 !important; break-inside: avoid; }
  .wd-code { background: #f8f8f8 !important; border-color: #d4d4d4 !important; overflow: visible !important; break-inside: auto; }
  .wd-code-bar { background: #efefef !important; border-color: #d4d4d4 !important; break-after: avoid; }
  .wd-lang, .wd-copy-btn { color: #333333 !important; }
  .wd-code pre, .wd-tool-pre { color: #111111 !important; background: #f8f8f8 !important; font-size: 9.5pt; line-height: 1.45; white-space: pre-wrap !important; overflow-wrap: anywhere !important; word-break: break-word !important; overflow: visible !important; max-height: none !important; }
  .wd-table-wrap { overflow: visible !important; border-color: #d4d4d4; break-inside: auto; }
  .wd-prose table { font-size: 9.5pt; table-layout: auto; }
  .wd-prose thead { display: table-header-group; }
  .wd-prose tr { break-inside: avoid; }
  .wd-prose th, .wd-prose td { padding: 5pt 7pt; border-color: #e0e0e0; overflow-wrap: anywhere; }
  .wd-prose th { background: #f3f3f3 !important; color: #111111 !important; }
  .wd-tool { border-color: #d4d4d4; overflow: visible !important; break-inside: auto; }
  .wd-tool-head { border-color: #e0e0e0; break-after: avoid; }
  .wd-fold { background: #ffffff !important; border-color: #d4d4d4; }
  .wd-fold > summary { break-after: avoid; }
  .wd-fold[open] > summary { border-color: #e0e0e0; }
  .wd-fold > summary, .wd-fold-content, .wd-tool-chip, .wd-tool-label, .wd-tool-status { color: #222222 !important; background: transparent !important; }
  .wd-file-chip { color: #222222 !important; border-color: #cccccc; background: #ffffff !important; }
  .wd-colophon { margin-top: 16px; padding-top: 12px; padding-bottom: 0; border-top: 1px solid #d4d4d4; break-inside: avoid; }
  .wd-colophon-title, .wd-colophon-link { color: #222222 !important; }
  a { text-decoration: none; }
}
`;

const OBSIDIAN_CSS = `
:root, body.wd-tpl-obsidian-editorial {
  --wd-bg: #0f1117;
  --wd-surface: #171a23;
  --wd-text: #e6e9f2;
  --wd-accent: #d4af6a;
  --wd-muted: #9299ad;
  --wd-border: rgba(230, 233, 242, 0.09);
  --wd-border-strong: rgba(212, 175, 106, 0.38);
  --wd-accent-soft: rgba(212, 175, 106, 0.12);
  --wd-badge-bg: rgba(230, 233, 242, 0.07);
  --wd-badge-fg: #d4af6a;
  --wd-user-surface: #13161e;
  --wd-user-border: rgba(212, 175, 106, 0.22);
  --wd-quote-bg: rgba(212, 175, 106, 0.06);
  --wd-inline-code-bg: rgba(212, 175, 106, 0.1);
  --wd-inline-code-fg: #edd29b;
  --wd-fold-bg: rgba(15, 17, 23, 0.45);
  --wd-thinking-fg: #b4bccd;
  --wd-code-bg: #0b0d13;
  --wd-code-bar-bg: #141720;
  --wd-code-border: rgba(212, 175, 106, 0.2);
  --wd-code-fg: #dfe4f0;
  --wd-code-muted: #a4abbf;
  --wd-font-sans: "Avenir Next", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  --wd-font-serif: Georgia, "Iowan Old Style", "Times New Roman", "Songti SC", "Noto Serif SC", "SimSun", serif;
  --wd-font-mono: "SFMono-Regular", "JetBrains Mono", Consolas, "Liberation Mono", monospace;
  --wd-font-index: Georgia, "Times New Roman", serif;
  --wd-index-color: #d4af6a;
  --wd-radius: 4px;
  --wd-radius-sm: 3px;
  --wd-radius-xs: 3px;
  --wd-max-width: 1000px;
  --wd-turn-gap: 28px;
  --wd-line-height: 1.82;
  --wd-title-size: 38px;
  --wd-title-weight: 500;
  --wd-title-tracking: -0.01em;
}
body.wd-tpl-obsidian-editorial { background-image: radial-gradient(ellipse 80% 40% at 50% -10%, rgba(212, 175, 106, 0.09), transparent 70%); background-repeat: no-repeat; }
body.wd-tpl-obsidian-editorial .wd-masthead { border-top: 4px double rgba(212, 175, 106, 0.65); border-bottom: 1px solid rgba(212, 175, 106, 0.25); padding-bottom: 18px; }
body.wd-tpl-obsidian-editorial .wd-brand-name { font-family: var(--wd-font-serif); font-size: 17px; letter-spacing: 0.06em; color: #f1e3c2; }
body.wd-tpl-obsidian-editorial .wd-title { font-family: var(--wd-font-serif); color: #f4f1ea; }
body.wd-tpl-obsidian-editorial .wd-eyebrow { color: #d4af6a; }
body.wd-tpl-obsidian-editorial .wd-hero { padding-bottom: 30px; border-bottom: 1px solid rgba(212, 175, 106, 0.28); }
body.wd-tpl-obsidian-editorial .wd-meta-strip { border-top: 1px solid rgba(230, 233, 242, 0.08); padding-top: 14px; }
body.wd-tpl-obsidian-editorial .wd-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; border-top: 1px solid rgba(212, 175, 106, 0.25); border-bottom: 1px solid rgba(212, 175, 106, 0.25); }
body.wd-tpl-obsidian-editorial .wd-stat { background: transparent; border: 0; border-right: 1px solid rgba(230, 233, 242, 0.08); border-radius: 0; padding: 16px 18px; }
body.wd-tpl-obsidian-editorial .wd-stat:nth-child(4n) { border-right: 0; }
body.wd-tpl-obsidian-editorial .wd-stat-value { color: #edd29b; font-weight: 500; font-size: 21px; }
body.wd-tpl-obsidian-editorial .wd-role-assistant .wd-turn-body { border-top: 2px solid rgba(212, 175, 106, 0.55); box-shadow: 0 18px 40px rgba(0, 0, 0, 0.28); }
body.wd-tpl-obsidian-editorial .wd-role-user .wd-turn-body { border-left: 3px solid rgba(212, 175, 106, 0.65); }
body.wd-tpl-obsidian-editorial .wd-prose h2, body.wd-tpl-obsidian-editorial .wd-prose h3 { font-family: var(--wd-font-serif); font-weight: 500; color: #f0e7d2; }
body.wd-tpl-obsidian-editorial .wd-turn-index { font-size: 23px; font-weight: 400; }
body.wd-tpl-obsidian-editorial .wd-colophon { border-top: 1px solid rgba(212, 175, 106, 0.28); padding-top: 24px; }
body.wd-tpl-obsidian-editorial .wd-brand-mark { padding: 5px; border: 1px solid rgba(212, 175, 106, 0.45); border-radius: 50%; background: #12151d; }
@media (max-width: 760px) {
  body.wd-tpl-obsidian-editorial .wd-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  body.wd-tpl-obsidian-editorial .wd-stat:nth-child(2n) { border-right: 0; }
}
`;

const MATCHA_CSS = `
:root, body.wd-tpl-matcha-parchment {
  --wd-bg: #f4f7ef;
  --wd-surface: #fbfdf8;
  --wd-text: #2b3a26;
  --wd-accent: #3b6d11;
  --wd-muted: #687d5e;
  --wd-border: #c9d6be;
  --wd-border-strong: #a8bf97;
  --wd-accent-soft: #e6f0dc;
  --wd-badge-bg: #edf3e6;
  --wd-badge-fg: #3b6d11;
  --wd-user-surface: #eff5e8;
  --wd-user-border: #c4d6b3;
  --wd-quote-bg: #eef5e6;
  --wd-inline-code-bg: #eaf2e2;
  --wd-inline-code-fg: #2d5715;
  --wd-fold-bg: #f4f8ee;
  --wd-thinking-fg: #4d6143;
  --wd-code-bg: #f3f7ee;
  --wd-code-bar-bg: #e6f0dc;
  --wd-code-border: #c9d6be;
  --wd-code-fg: #25331f;
  --wd-code-muted: #4e673f;
  --wd-danger: #b42318;
  --wd-font-sans: "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  --wd-font-serif: "Iowan Old Style", "Palatino Linotype", "Book Antiqua", "Songti SC", "Noto Serif SC", "SimSun", serif;
  --wd-font-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  --wd-font-index: "Iowan Old Style", Georgia, serif;
  --wd-index-color: #3b6d11;
  --wd-radius: 16px;
  --wd-radius-sm: 12px;
  --wd-radius-xs: 9px;
  --wd-card-shadow: 0 8px 24px rgba(59, 109, 17, 0.05), 0 1px 2px rgba(43, 58, 38, 0.04);
  --wd-max-width: 920px;
  --wd-body-size: 15px;
  --wd-line-height: 1.88;
  --wd-turn-gap: 28px;
  --wd-title-size: 34px;
  --wd-gutter-width: 52px;
}
body.wd-tpl-matcha-parchment {
  background-color: #f4f7ef;
  background-image: radial-gradient(rgba(59, 109, 17, 0.11) 1px, transparent 1px);
  background-size: 22px 22px;
}
body.wd-tpl-matcha-parchment .wd-masthead { background: rgba(251, 253, 248, 0.88); border: 1px solid #c9d6be; border-radius: 18px; margin-top: 22px; padding-top: 18px; padding-bottom: 18px; box-shadow: var(--wd-card-shadow); width: calc(100% - 64px); max-width: 856px; }
body.wd-tpl-matcha-parchment .wd-masthead, body.wd-tpl-matcha-parchment .wd-hero, body.wd-tpl-matcha-parchment .wd-toolbar { margin-left: auto; margin-right: auto; }
body.wd-tpl-matcha-parchment .wd-brand-name { font-family: var(--wd-font-serif); font-size: 18px; color: #2b3a26; }
body.wd-tpl-matcha-parchment .wd-title { font-family: var(--wd-font-serif); font-weight: 600; color: #263620; letter-spacing: -0.01em; }
body.wd-tpl-matcha-parchment .wd-hero { background: #fbfdf8; border: 1px solid #c9d6be; border-radius: 20px; padding: 30px 32px 26px; position: relative; box-shadow: var(--wd-card-shadow); }
body.wd-tpl-matcha-parchment .wd-hero::before { content: ''; position: absolute; top: -11px; left: 42px; width: 108px; height: 22px; background: rgba(168, 196, 138, 0.45); border: 1px solid rgba(120, 155, 92, 0.25); transform: rotate(-3deg); border-radius: 2px; pointer-events: none; }
body.wd-tpl-matcha-parchment .wd-stat { border-color: #d3dec9; background: #f7faf3; }
body.wd-tpl-matcha-parchment .wd-stat-value { color: #3b6d11; font-family: var(--wd-font-serif); font-weight: 700; font-size: 22px; }
body.wd-tpl-matcha-parchment .wd-toolbar { margin-top: 18px; }
body.wd-tpl-matcha-parchment .wd-btn { background: #fbfdf8; border-color: #b7caa6; color: #2f4b23; border-radius: 999px; padding: 6px 15px; }
body.wd-tpl-matcha-parchment .wd-btn:hover { background: #e6f0dc; color: #2d5715; }
body.wd-tpl-matcha-parchment .wd-role-user .wd-turn-body { border-style: solid; }
body.wd-tpl-matcha-parchment .wd-role-assistant .wd-turn-body { border-top-width: 3px; border-top-color: #7ca45c; }
body.wd-tpl-matcha-parchment .wd-prose h2, body.wd-tpl-matcha-parchment .wd-prose h3 { font-family: var(--wd-font-serif); color: #2d4a1e; }
body.wd-tpl-matcha-parchment .wd-turn-index { font-size: 24px; font-weight: 600; font-style: italic; }
body.wd-tpl-matcha-parchment .wd-role-badge { border: 1px solid #bfd2ae; }
body.wd-tpl-matcha-parchment .wd-colophon { position: relative; background: #2f4f1e; color: #e6f0dc; border-radius: 16px 16px 0 0; margin-bottom: 0; padding-bottom: 34px; width: calc(100% - 64px); max-width: 856px; }
@media (max-width: 760px) {
  body.wd-tpl-matcha-parchment .wd-masthead, body.wd-tpl-matcha-parchment .wd-colophon { width: calc(100% - 32px); max-width: none; margin-left: auto; margin-right: auto; }
}
body.wd-tpl-matcha-parchment .wd-colophon::before { content: ''; position: absolute; top: -14px; left: 34px; width: 34px; height: 18px; background: #3b6d11; border-radius: 6px 6px 0 0; }
body.wd-tpl-matcha-parchment .wd-colophon-title { color: #f4f9ef; }
body.wd-tpl-matcha-parchment .wd-colophon-sub { color: #c5dab5; }
body.wd-tpl-matcha-parchment .wd-colophon-link { color: #d9edb9; }
@media print {
  body.wd-tpl-matcha-parchment .wd-masthead, body.wd-tpl-matcha-parchment .wd-hero { background: #ffffff !important; border-color: #cccccc !important; box-shadow: none !important; padding: 12px 14px; }
  body.wd-tpl-matcha-parchment .wd-hero::before, body.wd-tpl-matcha-parchment .wd-colophon::before { display: none !important; }
  body.wd-tpl-matcha-parchment .wd-colophon { background: #ffffff !important; color: #333333 !important; border-radius: 0; }
}
`;

const AURORA_CSS = `
:root, body.wd-tpl-aurora-glass {
  --wd-bg: #0d1021;
  --wd-surface: rgba(24, 29, 54, 0.62);
  --wd-text: #eef1ff;
  --wd-accent: #5eead4;
  --wd-muted: #a1accf;
  --wd-border: rgba(255, 255, 255, 0.11);
  --wd-border-strong: rgba(94, 234, 212, 0.35);
  --wd-accent-soft: rgba(94, 234, 212, 0.12);
  --wd-badge-bg: rgba(167, 139, 250, 0.16);
  --wd-badge-fg: #c4b5fd;
  --wd-user-surface: rgba(34, 211, 238, 0.07);
  --wd-user-border: rgba(34, 211, 238, 0.24);
  --wd-quote-bg: rgba(139, 92, 246, 0.1);
  --wd-inline-code-bg: rgba(94, 234, 212, 0.1);
  --wd-inline-code-fg: #99f6e4;
  --wd-fold-bg: rgba(10, 13, 30, 0.36);
  --wd-thinking-fg: #b8c1e3;
  --wd-code-bg: rgba(7, 10, 25, 0.78);
  --wd-code-bar-bg: rgba(22, 27, 52, 0.85);
  --wd-code-border: rgba(167, 139, 250, 0.24);
  --wd-code-fg: #e2e8f0;
  --wd-code-muted: #a5b4fc;
  --wd-danger: #fb7185;
  --wd-font-sans: "Inter", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --wd-font-mono: "JetBrains Mono", "SFMono-Regular", Consolas, monospace;
  --wd-radius: 20px;
  --wd-radius-sm: 16px;
  --wd-radius-xs: 12px;
  --wd-card-shadow: 0 24px 60px rgba(2, 4, 18, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.09);
  --wd-max-width: 1040px;
  --wd-body-size: 14.5px;
  --wd-title-size: 38px;
  --wd-turn-gap: 26px;
  --wd-gutter-width: 44px;
}
body.wd-tpl-aurora-glass { overflow-x: hidden; }
body.wd-tpl-aurora-glass::before {
  content: '';
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background:
    radial-gradient(circle at 14% 12%, rgba(139, 92, 246, 0.32), transparent 36%),
    radial-gradient(circle at 86% 18%, rgba(34, 211, 238, 0.24), transparent 34%),
    radial-gradient(circle at 50% 62%, rgba(16, 185, 129, 0.16), transparent 42%),
    radial-gradient(circle at 88% 88%, rgba(99, 102, 241, 0.22), transparent 32%);
}
body.wd-tpl-aurora-glass .wd-masthead { margin-top: 20px; border-radius: 20px; background: rgba(20, 24, 48, 0.45); border: 1px solid rgba(255, 255, 255, 0.1); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); padding-bottom: 16px; }
body.wd-tpl-aurora-glass .wd-brand-name { font-size: 16px; background: linear-gradient(90deg, #c4b5fd, #67e8f9, #5eead4); -webkit-background-clip: text; background-clip: text; color: transparent; }
body.wd-tpl-aurora-glass .wd-title { font-weight: 800; letter-spacing: -0.03em; background: linear-gradient(100deg, #ffffff 10%, #c4b5fd 48%, #5eead4 92%); -webkit-background-clip: text; background-clip: text; color: transparent; }
body.wd-tpl-aurora-glass .wd-eyebrow { color: #5eead4; }
body.wd-tpl-aurora-glass .wd-stat, body.wd-tpl-aurora-glass .wd-turn-body {
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
}
body.wd-tpl-aurora-glass .wd-stat { background: rgba(255, 255, 255, 0.045); border-color: rgba(255, 255, 255, 0.1); }
body.wd-tpl-aurora-glass .wd-stat-value { background: linear-gradient(90deg, #e0e7ff, #5eead4); -webkit-background-clip: text; background-clip: text; color: transparent; }
body.wd-tpl-aurora-glass .wd-role-assistant .wd-turn-body { border-color: rgba(167, 139, 250, 0.24); }
body.wd-tpl-aurora-glass .wd-role-user .wd-role-badge { background: rgba(34, 211, 238, 0.14); color: #67e8f9; }
body.wd-tpl-aurora-glass .wd-role-assistant .wd-role-badge { background: linear-gradient(90deg, rgba(139, 92, 246, 0.22), rgba(34, 211, 238, 0.16)); color: #c4b5fd; }
body.wd-tpl-aurora-glass .wd-tool-chip { background: linear-gradient(90deg, rgba(139, 92, 246, 0.18), rgba(20, 184, 166, 0.14)); color: #99f6e4; border: 1px solid rgba(94, 234, 212, 0.2); }
body.wd-tpl-aurora-glass .wd-turn-index { background: linear-gradient(180deg, #c4b5fd, #5eead4); -webkit-background-clip: text; background-clip: text; color: transparent; font-size: 17px; font-weight: 700; }
body.wd-tpl-aurora-glass .wd-btn { background: rgba(255, 255, 255, 0.05); border-color: rgba(255, 255, 255, 0.14); color: #dfe7ff; }
body.wd-tpl-aurora-glass .wd-btn:hover { border-color: rgba(94, 234, 212, 0.55); color: #5eead4; }
body.wd-tpl-aurora-glass .wd-colophon { border-top: 1px solid rgba(255, 255, 255, 0.1); margin-bottom: 20px; }
body.wd-tpl-aurora-glass .wd-colophon-title { color: #e0e7ff; }
body.wd-tpl-aurora-glass .wd-brand-mark, body.wd-tpl-aurora-glass .wd-colophon-brand .wd-brand-mark { filter: drop-shadow(0 0 12px rgba(94, 234, 212, 0.35)); }
@media print {
  body.wd-tpl-aurora-glass .wd-title, body.wd-tpl-aurora-glass .wd-stat-value, body.wd-tpl-aurora-glass .wd-brand-name, body.wd-tpl-aurora-glass .wd-turn-index { background: none !important; -webkit-text-fill-color: #111111 !important; color: #111111 !important; }
  body.wd-tpl-aurora-glass .wd-masthead { background: #ffffff !important; border: 0; border-bottom: 2px solid #111111 !important; backdrop-filter: none; border-radius: 0; margin-top: 0; }
}
`;

const SWISS_CSS = `
:root, body.wd-tpl-swiss-minimal {
  --wd-bg: #ffffff;
  --wd-surface: #ffffff;
  --wd-text: #111111;
  --wd-accent: #16a34a;
  --wd-muted: #666666;
  --wd-border: #e4e4e4;
  --wd-border-strong: #111111;
  --wd-accent-soft: #ecfdf3;
  --wd-badge-bg: #f2f2f2;
  --wd-badge-fg: #111111;
  --wd-user-surface: #fafafa;
  --wd-user-border: #e4e4e4;
  --wd-quote-bg: #f7f7f7;
  --wd-inline-code-bg: #f4f4f4;
  --wd-inline-code-fg: #111111;
  --wd-fold-bg: #ffffff;
  --wd-thinking-fg: #3d3d3d;
  --wd-code-bg: #f7f7f7;
  --wd-code-bar-bg: #ffffff;
  --wd-code-border: #dcdcdc;
  --wd-code-fg: #111111;
  --wd-code-muted: #555555;
  --wd-danger: #dc2626;
  --wd-font-sans: "Helvetica Neue", Helvetica, Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  --wd-font-mono: "SFMono-Regular", "Roboto Mono", Consolas, "Liberation Mono", monospace;
  --wd-font-index: "Helvetica Neue", Helvetica, Arial, sans-serif;
  --wd-index-color: #111111;
  --wd-radius: 0px;
  --wd-radius-sm: 0px;
  --wd-radius-xs: 0px;
  --wd-max-width: 1040px;
  --wd-body-size: 14.5px;
  --wd-line-height: 1.78;
  --wd-title-size: 44px;
  --wd-title-weight: 800;
  --wd-title-tracking: -0.035em;
  --wd-turn-gap: 0px;
  --wd-gutter-width: 92px;
}
body.wd-tpl-swiss-minimal .wd-masthead { border-top: 6px solid #111111; border-bottom: 1px solid #111111; padding-top: 18px; padding-bottom: 14px; margin-top: 24px; }
body.wd-tpl-swiss-minimal .wd-brand-name { text-transform: uppercase; letter-spacing: 0.08em; font-weight: 800; }
body.wd-tpl-swiss-minimal .wd-hero { margin-top: 40px; padding-bottom: 28px; border-bottom: 2px solid #111111; }
body.wd-tpl-swiss-minimal .wd-eyebrow { color: #16a34a; font-weight: 700; }
body.wd-tpl-swiss-minimal .wd-stats { gap: 0; border: 1px solid #111111; grid-template-columns: repeat(4, minmax(0, 1fr)); }
body.wd-tpl-swiss-minimal .wd-stat { border: 0; border-right: 1px solid #111111; border-bottom: 1px solid #111111; }
body.wd-tpl-swiss-minimal .wd-stat:nth-child(4n) { border-right: 0; }
body.wd-tpl-swiss-minimal .wd-stat:nth-child(n+5) { border-bottom: 0; }
body.wd-tpl-swiss-minimal .wd-stat-value { font-size: 23px; font-weight: 700; letter-spacing: -0.03em; }
body.wd-tpl-swiss-minimal .wd-toolbar { margin: 20px 0 8px; }
body.wd-tpl-swiss-minimal .wd-btn { background: #ffffff; color: #111111; border: 1px solid #111111; text-transform: uppercase; letter-spacing: 0.06em; font-size: 11px; font-weight: 600; padding: 7px 14px; }
body.wd-tpl-swiss-minimal .wd-btn:hover { background: #111111; color: #ffffff; }
body.wd-tpl-swiss-minimal .wd-turns { border-top: 0; }
body.wd-tpl-swiss-minimal .wd-turn { border-bottom: 1px solid #111111; padding: 28px 0 30px; gap: 24px; }
body.wd-tpl-swiss-minimal .wd-turn-gutter { padding-top: 2px; border-top: 3px solid #16a34a; margin-top: 2px; padding-top: 8px; text-align: left; }
body.wd-tpl-swiss-minimal .wd-turn-index { font-size: 28px; font-weight: 800; letter-spacing: -0.04em; color: #111111; }
body.wd-tpl-swiss-minimal .wd-role-user .wd-turn-body { border-left: 0; }
body.wd-tpl-swiss-minimal .wd-turn-body { border: 0; padding: 0; background: transparent; box-shadow: none; }
body.wd-tpl-swiss-minimal .wd-role-user .wd-turn-body { background: transparent; }
body.wd-tpl-swiss-minimal .wd-role-badge { border-radius: 0; text-transform: uppercase; letter-spacing: 0.1em; font-size: 10.5px; background: #111111; color: #ffffff; padding: 4px 9px; }
body.wd-tpl-swiss-minimal .wd-role-assistant .wd-role-badge { background: #ecfdf3; color: #15803d; border: 1px solid #16a34a; }
body.wd-tpl-swiss-minimal .wd-prose h2, body.wd-tpl-swiss-minimal .wd-prose h3 { font-weight: 700; letter-spacing: -0.025em; }
body.wd-tpl-swiss-minimal .wd-prose blockquote { border-left: 3px solid #111111; border-radius: 0; }
body.wd-tpl-swiss-minimal .wd-prose code { border-radius: 0; }
body.wd-tpl-swiss-minimal .wd-table-wrap { border: 0; border-top: 2px solid #111111; border-bottom: 2px solid #111111; border-radius: 0; }
body.wd-tpl-swiss-minimal .wd-prose th { background: #ffffff; border-bottom: 1px solid #111111; }
body.wd-tpl-swiss-minimal .wd-code, body.wd-tpl-swiss-minimal .wd-fold, body.wd-tpl-swiss-minimal .wd-tool { border-radius: 0; }
body.wd-tpl-swiss-minimal .wd-code { border-color: #111111; }
body.wd-tpl-swiss-minimal .wd-code-bar { border-bottom-color: #111111; }
body.wd-tpl-swiss-minimal .wd-copy-btn { border-color: #111111; color: #111111; }
body.wd-tpl-swiss-minimal .wd-copy-btn:hover { background: #111111; color: #ffffff; }
body.wd-tpl-swiss-minimal .wd-fold { border-color: #d4d4d4; }
body.wd-tpl-swiss-minimal .wd-tool-chip { border-radius: 0; background: #f0fdf4; border: 1px solid #16a34a; color: #15803d; }
body.wd-tpl-swiss-minimal .wd-file-chip { border-radius: 0; border-color: #111111; }
body.wd-tpl-swiss-minimal .wd-colophon { border-top: 4px solid #111111; padding-top: 20px; margin-bottom: 32px; }
@media (max-width: 760px) {
  body.wd-tpl-swiss-minimal .wd-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  body.wd-tpl-swiss-minimal .wd-stat:nth-child(2n) { border-right: 0; }
  body.wd-tpl-swiss-minimal .wd-stat:nth-child(2) { border-right: 0; }
  body.wd-tpl-swiss-minimal .wd-stat:nth-child(3) { border-bottom: 0; }
  body.wd-tpl-swiss-minimal .wd-stat:nth-child(4) { border-bottom: 0; }
  body.wd-tpl-swiss-minimal .wd-turn { padding: 22px 0 24px; }
}
`;

const CLEAN_PRINT_CSS = `
:root, body.wd-tpl-clean-print {
  --wd-bg: #ffffff;
  --wd-surface: #ffffff;
  --wd-text: #111827;
  --wd-accent: #16a34a;
  --wd-muted: #4b5563;
  --wd-border: #e5e7eb;
  --wd-border-strong: #9ca3af;
  --wd-accent-soft: #f0fdf4;
  --wd-badge-bg: #f3f4f6;
  --wd-badge-fg: #111827;
  --wd-user-surface: #ffffff;
  --wd-user-border: #e5e7eb;
  --wd-quote-bg: #ffffff;
  --wd-inline-code-bg: #f9fafb;
  --wd-inline-code-fg: #111827;
  --wd-fold-bg: #ffffff;
  --wd-thinking-fg: #374151;
  --wd-code-bg: #fafafa;
  --wd-code-bar-bg: #ffffff;
  --wd-code-border: #e5e7eb;
  --wd-code-fg: #111827;
  --wd-code-muted: #4b5563;
  --wd-font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --wd-font-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  --wd-font-index: "SFMono-Regular", Consolas, monospace;
  --wd-radius: 6px;
  --wd-radius-sm: 4px;
  --wd-radius-xs: 4px;
  --wd-max-width: 880px;
  --wd-body-size: 14px;
  --wd-line-height: 1.75;
  --wd-title-size: 30px;
  --wd-title-weight: 700;
  --wd-turn-gap: 18px;
  --wd-gutter-width: 42px;
}
body.wd-tpl-clean-print .wd-masthead { border-bottom: 1px solid #e5e7eb; padding-bottom: 16px; }
body.wd-tpl-clean-print .wd-hero { border-left: 3px solid #16a34a; padding-left: 20px; }
body.wd-tpl-clean-print .wd-title { color: #111827; }
body.wd-tpl-clean-print .wd-stat { box-shadow: none; }
body.wd-tpl-clean-print .wd-turn-body { box-shadow: none; border-left: 2px solid #16a34a; }
body.wd-tpl-clean-print .wd-prose blockquote { border-radius: 0; border-left-color: #16a34a; background: transparent; }
body.wd-tpl-clean-print .wd-colophon { border-top: 1px solid #e5e7eb; }
@media print {
  body.wd-tpl-clean-print .wd-hero { border-left: 3px solid #16a34a !important; background: #ffffff !important; }
  body.wd-tpl-clean-print .wd-turn-body, body.wd-tpl-clean-print .wd-role-user .wd-turn-body { border-left: 2px solid #16a34a !important; border-top-color: #e5e7eb !important; border-right-color: #e5e7eb !important; border-bottom-color: #e5e7eb !important; }
  body.wd-tpl-clean-print .wd-prose h2, body.wd-tpl-clean-print .wd-prose h3, body.wd-tpl-clean-print .wd-prose h4 { color: #111827 !important; }
  body.wd-tpl-clean-print .wd-prose blockquote { background: #ffffff !important; border-left-color: #16a34a !important; }
}
`;

const MATCHA_PRINT_CSS = `
:root, body.wd-tpl-matcha-print {
  --wd-bg: #ffffff;
  --wd-surface: #ffffff;
  --wd-text: #25331f;
  --wd-accent: #3b6d11;
  --wd-muted: #5c7050;
  --wd-border: #d3dec9;
  --wd-border-strong: #9fb68b;
  --wd-accent-soft: #eef5e6;
  --wd-badge-bg: #eef5e6;
  --wd-badge-fg: #3b6d11;
  --wd-user-surface: #ffffff;
  --wd-user-border: #c9d6be;
  --wd-quote-bg: #f3f7ee;
  --wd-inline-code-bg: #f3f7ee;
  --wd-inline-code-fg: #2d5715;
  --wd-fold-bg: #ffffff;
  --wd-thinking-fg: #3f5434;
  --wd-code-bg: #f3f7ee;
  --wd-code-bar-bg: #eaf2e2;
  --wd-code-border: #c9d6be;
  --wd-code-fg: #25331f;
  --wd-code-muted: #4e673f;
  --wd-font-sans: "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif;
  --wd-font-mono: "SFMono-Regular", Consolas, "Liberation Mono", "Microsoft YaHei", monospace;
  --wd-font-index: "Iowan Old Style", Georgia, serif;
  --wd-index-color: #3b6d11;
  --wd-radius: 10px;
  --wd-radius-sm: 8px;
  --wd-radius-xs: 6px;
  --wd-card-shadow: none;
  --wd-max-width: 860px;
  --wd-body-size: 15px;
  --wd-line-height: 1.75;
  --wd-title-size: 28px;
  --wd-turn-gap: 18px;
  --wd-gutter-width: 44px;
}
body.wd-tpl-matcha-print { background: #ffffff; }
body.wd-tpl-matcha-print .wd-masthead { border-bottom: 2px solid #3b6d11; padding-bottom: 14px; }
body.wd-tpl-matcha-print .wd-title, body.wd-tpl-matcha-print .wd-prose h2 { color: #3b6d11; }
body.wd-tpl-matcha-print .wd-prose h3, body.wd-tpl-matcha-print .wd-prose h4 { color: #25331f; }
body.wd-tpl-matcha-print .wd-turn-body { box-shadow: none; border-color: #d3dec9; }
body.wd-tpl-matcha-print .wd-role-user .wd-turn-body { border-left: 3px solid #3b6d11; }
body.wd-tpl-matcha-print .wd-role-assistant .wd-turn-body { border-top: 2px solid #3b6d11; }
body.wd-tpl-matcha-print .wd-colophon { border-top: 1px solid #b7caa6; }
@media print {
  body.wd-tpl-matcha-print .wd-eyebrow,
  body.wd-tpl-matcha-print .wd-tagline,
  body.wd-tpl-matcha-print .wd-issue { display: none !important; }
  body.wd-tpl-matcha-print .wd-title,
  body.wd-tpl-matcha-print .wd-prose h2 { color: #3b6d11 !important; }
  body.wd-tpl-matcha-print .wd-prose h3,
  body.wd-tpl-matcha-print .wd-prose h4 { color: #25331f !important; }
  body.wd-tpl-matcha-print .wd-prose blockquote { background: #f3f7ee !important; border-left-color: #3b6d11 !important; color: #25331f !important; }
  body.wd-tpl-matcha-print .wd-code, body.wd-tpl-matcha-print .wd-code pre { background: #f3f7ee !important; border-color: #c9d6be !important; }
  body.wd-tpl-matcha-print .wd-code-bar { background: #eaf2e2 !important; border-bottom-color: #c9d6be !important; }
  body.wd-tpl-matcha-print .wd-prose code { background: #f3f7ee !important; color: #25331f !important; }
  body.wd-tpl-matcha-print .wd-prose th { background: #eaf2e2 !important; color: #25331f !important; }
  body.wd-tpl-matcha-print .wd-turn-body, body.wd-tpl-matcha-print .wd-role-user .wd-turn-body { border-color: #c9d6be !important; border-left-color: #3b6d11 !important; }
  body.wd-tpl-matcha-print .wd-role-assistant .wd-turn-body { border-top: 2px solid #3b6d11 !important; }
}
`;

const ACADEMIC_CSS = `
:root, body.wd-tpl-academic {
  --wd-bg: #ffffff;
  --wd-surface: #ffffff;
  --wd-text: #111111;
  --wd-accent: #222222;
  --wd-muted: #4a4a4a;
  --wd-border: #cfcfcf;
  --wd-border-strong: #222222;
  --wd-accent-soft: #f4f4f4;
  --wd-badge-bg: #ffffff;
  --wd-badge-fg: #111111;
  --wd-user-surface: #ffffff;
  --wd-user-border: #cfcfcf;
  --wd-quote-bg: #ffffff;
  --wd-inline-code-bg: #ffffff;
  --wd-inline-code-fg: #111111;
  --wd-fold-bg: #ffffff;
  --wd-thinking-fg: #333333;
  --wd-code-bg: #ffffff;
  --wd-code-bar-bg: #ffffff;
  --wd-code-border: #bdbdbd;
  --wd-code-fg: #111111;
  --wd-code-muted: #444444;
  --wd-font-sans: "Iowan Old Style", "Palatino Linotype", Georgia, "Times New Roman", "Songti SC", "Noto Serif SC", "SimSun", serif;
  --wd-font-serif: "Iowan Old Style", Georgia, "Times New Roman", "Songti SC", "Noto Serif SC", "SimSun", serif;
  --wd-font-mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  --wd-font-index: Georgia, "Times New Roman", serif;
  --wd-index-color: #111111;
  --wd-radius: 0px;
  --wd-radius-sm: 0px;
  --wd-radius-xs: 0px;
  --wd-card-shadow: none;
  --wd-max-width: 840px;
  --wd-body-size: 14.5px;
  --wd-line-height: 1.85;
  --wd-title-size: 32px;
  --wd-title-weight: 600;
  --wd-title-tracking: 0;
  --wd-turn-gap: 22px;
  --wd-gutter-width: 48px;
}
body.wd-tpl-academic .wd-masthead { margin-top: 24px; border-top: 2px solid #111111; border-bottom: 1px solid #111111; padding-top: 14px; padding-bottom: 14px; }
body.wd-tpl-academic .wd-title { font-family: var(--wd-font-serif); text-align: center; }
body.wd-tpl-academic .wd-eyebrow { text-align: center; color: #444444; letter-spacing: 0.2em; }
body.wd-tpl-academic .wd-hero { margin-top: 26px; border-top: 1px solid #111111; border-bottom: 1px solid #111111; padding: 20px 0 22px; }
body.wd-tpl-academic .wd-tagline { margin-left: auto; margin-right: auto; text-align: center; }
body.wd-tpl-academic .wd-meta-strip { justify-content: center; border-bottom: 1px solid #d4d4d4; padding-bottom: 14px; }
body.wd-tpl-academic .wd-stats { border: 1px solid #222222; border-radius: 0; gap: 0; }
body.wd-tpl-academic .wd-stat { border: 0; border-right: 1px solid #222222; border-radius: 0; background: #ffffff; padding: 10px 12px; }
body.wd-tpl-academic .wd-stat:last-child { border-right: 0; }
body.wd-tpl-academic .wd-stat-value { font-size: 17px; font-weight: 600; }
body.wd-tpl-academic .wd-role-badge { border: 1px solid #333333; border-radius: 0; background: #ffffff; }
body.wd-tpl-academic .wd-role-assistant .wd-role-badge { background: #ffffff; color: #111111; }
body.wd-tpl-academic .wd-turn-body { box-shadow: none; padding: 20px 24px; }
body.wd-tpl-academic .wd-prose blockquote { border-left: 2px solid #333333; border-radius: 0; background: #ffffff; font-style: italic; }
body.wd-tpl-academic .wd-table-wrap { border-color: #222222; }
body.wd-tpl-academic .wd-prose th { background: #ffffff; border-bottom: 1px solid #222222; }
body.wd-tpl-academic .wd-colophon { border-top: 1px solid #111111; }
@media print {
  body.wd-tpl-academic .wd-hero, body.wd-tpl-academic .wd-masthead { background: #ffffff !important; border-color: #111111 !important; }
  body.wd-tpl-academic .wd-stats, body.wd-tpl-academic .wd-stat, body.wd-tpl-academic .wd-prose blockquote { border-color: #333333 !important; background: #ffffff !important; }
  body.wd-tpl-academic .wd-title, body.wd-tpl-academic .wd-prose h2, body.wd-tpl-academic .wd-prose h3 { color: #111111 !important; font-family: Georgia, "Times New Roman", "Songti SC", "SimSun", serif; }
}
`;

const TEMPLATE_CSS = Object.freeze({
  'obsidian-editorial': OBSIDIAN_CSS,
  'matcha-parchment': MATCHA_CSS,
  'aurora-glass': AURORA_CSS,
  'swiss-minimal': SWISS_CSS,
  'clean-print': CLEAN_PRINT_CSS,
  'matcha-print': MATCHA_PRINT_CSS,
  'academic': ACADEMIC_CSS,
});

function buildTemplateCss(templateId) {
  const meta = getTemplateMeta(templateId);
  return BASE_CSS + '\n' + TEMPLATE_CSS[meta.id];
}

function buildBrandLogoSvg(templateId, size) {
  const meta = getTemplateMeta(templateId);
  const parsed = Number(size);
  const s = Number.isFinite(parsed) ? Math.min(40, Math.max(12, Math.round(parsed))) : 28;
  let shellFill = '#111111';
  let antennaFill = '#16a34a';
  let eyeFill = '#ffffff';
  let stroke = 'none';
  if (meta.id === 'obsidian-editorial') {
    shellFill = '#d4af6a';
    antennaFill = '#edd29b';
    eyeFill = '#0f1117';
  } else if (meta.id === 'matcha-parchment' || meta.id === 'matcha-print') {
    shellFill = '#f4f8ee';
    antennaFill = '#3b6d11';
    eyeFill = '#3b6d11';
    stroke = ' stroke="#3b6d11" stroke-width="2"';
  } else if (meta.id === 'aurora-glass') {
    shellFill = '#5eead4';
    antennaFill = '#a78bfa';
    eyeFill = '#0d1021';
  }
  return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
    + '<g transform="rotate(6 20 22)">'
    + '<rect x="18.2" y="6.5" width="3.6" height="7.5" rx="1.8" fill="' + antennaFill + '"/>'
    + '<circle cx="20" cy="5.5" r="3" fill="' + antennaFill + '"/>'
    + '<rect x="5" y="13" width="30" height="22.5" rx="7" fill="' + shellFill + '"' + stroke + '/>'
    + '<rect x="12.2" y="19.5" width="5" height="9.5" rx="2.5" fill="' + eyeFill + '"/>'
    + '<rect x="22.8" y="19.5" width="5" height="9.5" rx="2.5" fill="' + eyeFill + '"/>'
    + '</g></svg>';
}

module.exports = {
  EXPORT_TEMPLATES,
  PRINT_TEMPLATES,
  getTemplateMeta,
  buildTemplateCss,
  buildBrandLogoSvg,
};
