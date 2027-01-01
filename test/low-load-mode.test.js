'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const inject = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
const wallpaperVideo = fs.readFileSync(path.join(__dirname, '../scripts/wallpaper-video.js'), 'utf8');
const { DEFAULT_GLASS_STYLE } = require('../scripts/glass-presets.js');

test('low-load mode disables page-wide glass, animations, wallpaper and video', () => {
  assert.match(inject, /function applyLowLoad\(enabled\) \{[\s\S]*?docEl\.setAttribute\('data-wbs-low-load', '1'\)[\s\S]*?docEl\.removeAttribute\('data-wbs-low-load'\)/);
  assert.match(inject, /function applyLowLoad\(enabled\) \{[\s\S]*?window\.__wbsVideoRuntime\.play\(\)/);
  assert.match(inject, /html\[data-wbs-low-load="1"\] body \*:not\(#__wbs_low_load_never__\),html\[data-wbs-low-load="1"\] body \*:not\(#__wbs_low_load_never__\)::before,html\[data-wbs-low-load="1"\] body \*:not\(#__wbs_low_load_never__\)::after\{[^}]*backdrop-filter:none!important[^}]*animation-duration:0\.01ms!important[^}]*animation-iteration-count:1!important[^}]*transition-duration:0\.01ms!important/);
  assert.doesNotMatch(inject, /data-wbs-low-load="1"\] body \*[^{]*\{[^}]*animation:none!important/, 'animation:none breaks client popovers that mount on animationend (issue #64)');
  assert.match(inject, /html\[data-wbs-low-load="1"\] #root\{background:var\(--wb-bg-primary/);
  assert.match(inject, /html\[data-wbs-low-load="1"\] #wbs-video-wallpaper[^}]*display:none!important/);
  assert.match(wallpaperVideo, /getAttribute\('data-wbs-low-load'\) === '1'\) return;/);
});

test('low-load mode also reduces background polling and glass defaults off', () => {
  assert.equal(DEFAULT_GLASS_STYLE.enabled, false);
  assert.match(inject, /function setBuildInterval\(fn, delay\) \{[\s\S]*?delay < 5000 && typeof lowLoadEnabled === 'function' && lowLoadEnabled\(\)[\s\S]*?if \(now - lastRunAt < 5000\) return;/);
  assert.match(inject, /function refreshCtxOnly\(force\) \{\s*if \(!alive \|\| \(!force && \(document\.hidden \|\| \(typeof lowLoadEnabled === 'function' && lowLoadEnabled\(\)\)\)\)\) return;/);
  assert.match(inject, /function refreshSumOnly\(force\) \{\s*if \(!alive \|\| \(!force && \(document\.hidden \|\| \(typeof lowLoadEnabled === 'function' && lowLoadEnabled\(\)\)\)\)\) return;/);
  assert.match(inject, /var ctxTimer = setInterval\(function \(\) \{\s*if \(!alive \|\| document\.hidden \|\| \(typeof lowLoadEnabled === 'function' && lowLoadEnabled\(\)\)\) return;/);
  assert.match(inject, /var sessionDirtySidebarTimer = setInterval\(function \(\) \{\s*if \(typeof lowLoadEnabled === 'function' && lowLoadEnabled\(\)\) return;\s*pollSessionDirtySidebar\(\);/);
});

test('official WorkBuddy 5.14+ performance monitor overlay is hidden by default and toggleable via a single switch (PR #57)', () => {
  assert.match(inject, /html:not\(\[data-wbs-show-perf-monitor="1"\]\) \.workbuddy-performance-monitor,html:not\(\[data-wbs-show-perf-monitor="1"\]\) \[data-testid="performance-monitor"\]\{display:none!important\}/);
  assert.equal(inject.split('id="wbs-show-perf-monitor"').length - 1, 1, 'single perf monitor switch control');
  assert.match(inject, /function showPerfMonitorEnabled\(\) \{ try \{ return localStorage\.getItem\(SHOW_PERF_MONITOR_KEY\) === '1'; \}/);
  assert.doesNotMatch(inject, /function perfMonitorVisible\(/);
  assert.match(inject, /'显示官方性能监控浮窗': '/);
  assert.match(inject, /'已显示官方性能监控浮窗': '/);
  assert.match(inject, /'已隐藏官方性能监控浮窗': '/);
});

test('message center unread badge and mobile app guide banner can be hidden via a single switch (default off)', () => {
  assert.match(inject, /html\[data-wbs-hide-msg-nags="1"\] \.msg-center-bell-btn \.wb-badge-wrapper__indicator,html\[data-wbs-hide-msg-nags="1"\] \.conversation-long-task-guide\{display:none!important\}/);
  assert.equal(inject.split('id="wbs-hide-msg-nags"').length - 1, 1, 'single hide-msg-nags switch control');
  assert.match(inject, /function hideMsgNagsEnabled\(\) \{ try \{ return localStorage\.getItem\(HIDE_MSG_NAGS_KEY\) === '1'; \}/);
  assert.match(inject, /registerDisposer\(function \(\) \{ try \{ document\.documentElement\.removeAttribute\("data-wbs-hide-msg-nags"\); \} catch \(_\) \{\} \}\);/);
  assert.match(inject, /'隐藏消息红点与手机 App 引导横幅': '/);
  assert.match(inject, /'已隐藏消息红点与手机 App 引导横幅': '/);
  assert.match(inject, /'已恢复消息红点与手机 App 引导横幅': '/);
});
