'use strict';

// issue #60 性能回归守卫：面板毛玻璃单层化、切页/滚动交互降级、滚动路径去布局读取、
// 全局 observer 过滤/合并、隐藏页与常驻轮询降频。所有断言与 scripts/inject.js 同源。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const inject = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'inject.js'), 'utf8');

function ruleBody(selector) {
  const start = inject.indexOf("'" + selector);
  assert.ok(start >= 0, 'missing css rule ' + selector);
  const end = inject.indexOf("'", start + 1);
  return inject.slice(start, end);
}

test('panel glass is a single blur layer isolated from panel content', () => {
  const panel = ruleBody('.wbs-panel{');
  assert.doesNotMatch(panel, /backdrop-filter/, 'panel element itself must not own the blur');
  assert.match(panel, /background:transparent/, 'panel background moves to the ::before glass layer');
  assert.match(panel, /isolation:isolate/, 'negative z-index glass layer stays inside panel stacking context');
  assert.match(panel, /contain:layout paint style/);

  const glass = ruleBody('.wbs-panel::before{');
  assert.match(glass, /backdrop-filter:blur\(14px\) saturate\(1\.15\)/);
  assert.match(glass, /z-index:-1/);
  assert.match(glass, /pointer-events:none/);
  assert.match(glass, /background:color-mix\(in srgb,var\(--wb-bg-popover,#fff\) 80%,transparent\)/);

  assert.doesNotMatch(inject, /wbs-panel--interacting/, 'panel blur must not be toggled off while scrolling');
  assert.doesNotMatch(inject, /\.wbs-panel\.is-resizing::before\{backdrop-filter:none/, 'panel blur must not drop while resizing');
  assert.match(inject, /\.wbs-low-load \.wbs-panel,\.wbs-low-load \.wbs-panel::before,[^{]*\{backdrop-filter:none!important/);
});

test('cards, switches, select triggers and wallpaper badges no longer nest backdrop-filter', () => {
  const pcard = ruleBody('.wbs-pcard{');
  assert.doesNotMatch(pcard, /backdrop-filter/);
  assert.match(pcard, /box-shadow:inset 0 1px 0 rgba\(255,255,255,\.14\)/);

  const slider = ruleBody('.wbs-switch-slider{');
  assert.doesNotMatch(slider, /backdrop-filter/);

  const badge = ruleBody('.wbs-wp-badge{');
  assert.doesNotMatch(badge, /backdrop-filter/);

  const selectTrigger = inject.slice(inject.indexOf('html[data-wbs-theme-id="nebula"] .wbs-select-trigger{'));
  assert.match(selectTrigger.slice(0, 500), /backdrop-filter:none !important/);
});

test('panel glass stays stable during tab switches, panel scrolling and resizing', () => {
  assert.doesNotMatch(inject, /function markPanelInteracting\(ms\)/);
  assert.doesNotMatch(inject, /listen\(panel, 'scroll', function \(\) \{ markPanelInteracting\(140\); \}/);
  const switchTab = inject.slice(inject.indexOf('    function switchTab(name) {'), inject.indexOf('    var tabBtns'));
  assert.doesNotMatch(switchTab, /markPanelInteracting/);
  assert.match(inject, /\.wbs-panel\.is-resizing\{will-change:height\}/, 'resize still promotes the panel layer');
});

test('sleep pulse animates opacity only and respects reduced motion', () => {
  assert.match(inject, /@keyframes wbs-sleep-pulse\{0%,100%\{opacity:\.62\}50%\{opacity:1\}\}/);
  assert.match(inject, /@keyframes wbs-sleep-pulse-amber\{0%,100%\{opacity:\.62\}50%\{opacity:1\}\}/);
  assert.match(inject, /@media\(prefers-reduced-motion:reduce\)\{[^']*#wbs-fab-sleep-light\{animation:none!important\}\}/);
});

test('message list scroll no longer runs layout reads or composer sync every frame', () => {
  const scrollState = inject.slice(inject.indexOf('    function scheduleConversationUsageScrollState() {'), inject.indexOf('    function bindConversationUsageScroll(surface) {'));
  assert.doesNotMatch(scrollState, /positionConversationUsage\(\)/, 'scroll state handler must not read layout');
  assert.match(scrollState, /updateConversationUsageScrollState\(\)/);
  assert.match(inject, /listen\(window, 'scroll', scheduleUsageReposition, \{ passive: true \}\)/);
  assert.doesNotMatch(inject, /listen\(window, 'scroll', onInputSync, true\)/);
  assert.match(inject, /setBuildInterval\(function \(\) \{ if \(!document\.hidden\) syncConversationUsage\(\); \}, 2000\)/);
});

test('body observer ignores WorkDaddy UI mutations, throttles and pauses while scrolling', () => {
  assert.match(inject, /function isOwnWbsMutation\(record\)/);
  assert.match(inject, /\.closest\('\.wbs-root,#wbs-select-menu,#wbs-debug-panel,#wbs-style,\[data-wbs-panel-overlay\],\.wbs-session-usage-summary/);
  assert.match(inject, /var DOM_CHANGE_IDLE_MS = 150;/);
  assert.match(inject, /listen\(window, 'scroll', function \(\) \{ scrollActivityAt = Date\.now\(\); \}, \{ capture: true, passive: true \}\)/);
  assert.match(inject, /if \(sinceScroll < 200 && Date\.now\(\) - domChangeQueuedAt < 1500\)/);
  assert.match(inject, /bodyObserver = new MutationObserver\(scheduleDomChange\)/);
});

test('glass composer trigger sync skips scans when theme is not glass', () => {
  assert.match(inject, /var glassTriggersPatched = 0;/);
  assert.match(inject, /if \(!glass\) \{\s*if \(!glassTriggersPatched\) return;/);
  assert.match(inject, /if \(node\.getAttribute\('data-wbs-glass-trigger-patched'\) === '1'\) return;/);
});

test('select enhancer only scans newly added WorkDaddy-scoped nodes', () => {
  const start = inject.indexOf('bodyObserver = new MutationObserver(function (records) {\n        if (scanQueued) return;');
  assert.ok(start > 0, 'select enhancer observer missing');
  const block = inject.slice(start, start + 1800);
  assert.match(block, /if \(node\.matches && node\.matches\(SCOPE\)\)/);
  assert.match(block, /if \(node\.closest && node\.closest\(SCOPE\)\)/);
  assert.match(block, /if \(node\.querySelector && node\.querySelector\(SCOPE\)\)/);
  assert.match(block, /for \(var k = 0; k < added\.length; k\+\+\) \{ try \{ attach\(added\[k\]\); \} catch \(e\) \{\} \}/);
  assert.match(inject, /bodyObserver\.observe\(document\.body, \{ childList: true, subtree: true \}\)/);
});

test('no-disturb approval observer skips virtual message list churn', () => {
  assert.match(inject, /var ND_APPROVAL_SELECTOR = /);
  assert.match(inject, /function ndIsApprovalRelatedMutation\(node\)/);
  assert.match(inject, /\.closest\('\.cr-message-list,\[class\*="message-list"\],\[class\*="messageList"\],\.cr-message-list__content'\)/);
  assert.match(inject, /if \(rec\.type === 'attributes'\) \{\s*if \(ndIsApprovalRelatedMutation\(rec\.target\)\) ndQueueScanRoot\(rec\.target\);/);
  assert.match(inject, /if \(ndIsApprovalRelatedMutation\(added\[j\]\)\) ndQueueScanRoot\(added\[j\]\);/);
});

test('auto-continue legacy observer coalesces mutations to 120ms', () => {
  assert.match(inject, /mutTimer: null,/);
  assert.match(inject, /if \(c\.mutTimer\) return;\s*c\.mutTimer = setTimeout\(function \(\) \{\s*c\.mutTimer = null;[\s\S]{0,120}try \{ acOnMutation\(\); \} catch \(e\) \{\}\s*\}, 120\);/);
  assert.match(inject, /if \(c\.mutTimer\) \{ clearTimeout\(c\.mutTimer\); c\.mutTimer = null; \}/);
});

test('hidden panels and inactive panes stop polling', () => {
  assert.match(inject, /function updateDebugPanel\(\) \{\s*if \(!alive \|\| debugPanel\.style\.display !== 'block'\) return;/);
  assert.match(inject, /function applyAvatar\(\) \{\s*if \(CAPS\.nativeComposer \|\| !avatarLibrary \|\| document\.hidden\) return;/);
  assert.match(inject, /function fixWidgetIframeBg\(\) \{\s*if \(!alive \|\| document\.hidden\) return;/);
  assert.match(inject, /function syncThemeAuditRoot\(\) \{\s*if \(!themeAudit \|\| !alive \|\| document\.hidden\) return;/);
  assert.match(inject, /automationState\.pollTimer = setInterval\(function \(\) \{\s*if \(!alive \|\| document\.hidden \|\| !state\.open \|\| !automationPane \|\| !automationPane\.classList\.contains\('active'\)\) return;\s*load\(\);\s*\}, 2500\);/);
});

test('i18n observer is inactive for the source language and batches in rAF for English', () => {
  assert.match(inject, /var I18N_OBSERVE_OPTIONS = \{ subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: \['title', 'aria-label', 'placeholder', 'alt', 'data-tip'\] \};/);
  assert.match(inject, /if \(WBS_LANGUAGE !== 'zh'\) i18nObserver\.observe\(root, I18N_OBSERVE_OPTIONS\);/);
  assert.match(inject, /if \(i18nApplying \|\| WBS_LANGUAGE === 'zh'\) return;/);
  assert.match(inject, /if \(i18nPendingHosts\.length && i18nFrame == null\) i18nFrame = requestBuildFrame\(flushI18nHosts\);/);
  assert.match(inject, /if \(WBS_LANGUAGE === 'zh'\) i18nObserver\.disconnect\(\);\s*else i18nObserver\.observe\(root, I18N_OBSERVE_OPTIONS\);/);
});

test('positionFab resolves conversation geometry once per call', () => {
  const start = inject.indexOf('    function positionFab() {');
  const end = inject.indexOf('    setBuildTimeout(scheduleFabPos, 600);', start);
  const body = inject.slice(start, end);
  const calls = body.match(/findConversationArea\(/g) || [];
  assert.equal(calls.length, 1, 'positionFab resolves the area once instead of re-querying per helper');
  assert.match(body, /var area = WBS_COMPAT\.findConversationArea\(document\);/);
  assert.match(body, /ensureFabAnchorObserver\(area\)/);
  assert.match(body, /fabAnchorOffsets\(area\)/);
  assert.match(body, /readFabBottom\(area\)/);
  assert.match(body, /applyFabPosition\(fab, anchor\.right, saved == null \? anchor\.bottom : saved, area\)/);
  assert.match(inject, /function clampFabBottom\(bottom, height, area\) \{\s*var resolved = area \|\| WBS_COMPAT\.findConversationArea\(document\);/);
});
