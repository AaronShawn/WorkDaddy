'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const inject = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
const wallpaperVideo = fs.readFileSync(path.join(__dirname, '../scripts/wallpaper-video.js'), 'utf8');

test('low-load mode disables page-wide glass, animations, wallpaper and video', () => {
  assert.match(inject, /function applyLowLoad\(enabled\) \{[\s\S]*?docEl\.setAttribute\('data-wbs-low-load', '1'\)[\s\S]*?docEl\.removeAttribute\('data-wbs-low-load'\)/);
  assert.match(inject, /function applyLowLoad\(enabled\) \{[\s\S]*?window\.__wbsVideoRuntime\.play\(\)/);
  assert.match(inject, /html\[data-wbs-low-load="1"\] body \*:not\(#__wbs_low_load_never__\),html\[data-wbs-low-load="1"\] body \*:not\(#__wbs_low_load_never__\)::before,html\[data-wbs-low-load="1"\] body \*:not\(#__wbs_low_load_never__\)::after\{[^}]*backdrop-filter:none!important[^}]*animation:none!important/);
  assert.match(inject, /html\[data-wbs-low-load="1"\] #root\{background:var\(--wb-bg-primary/);
  assert.match(inject, /html\[data-wbs-low-load="1"\] #wbs-video-wallpaper[^}]*display:none!important/);
  assert.match(wallpaperVideo, /getAttribute\('data-wbs-low-load'\) === '1'\) return;/);
});
