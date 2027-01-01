'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createClientUpdateGuard, HOOK_ENDPOINT } = require('../scripts/client-update-guard.js');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-update-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clientRoot = path.join(root, 'client');
  const cacheDir = path.join(clientRoot, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(path.join(cacheDir, 'update-endpoint.json'), JSON.stringify({ endpoint: 'https://www.workbuddy.example' }));
  const stateDir = path.join(root, 'state');
  const targets = [{ key: 'demo', name: 'Demo Client', dataRoot: clientRoot }];
  return { root, clientRoot, cacheDir, stateDir, targets, file: path.join(cacheDir, 'update-endpoint.json') };
}

test('enable hooks the endpoint, persists state and re-hooks client write-backs', t => {
  const fx = fixture(t);
  const guard = createClientUpdateGuard({ stateDir: fx.stateDir, targets: fx.targets });
  const targets = guard.setEnabled('demo', true);
  assert.equal(targets[0].enabled, true);
  assert.equal(targets[0].currentEndpoint, HOOK_ENDPOINT);
  assert.equal(targets[0].originalEndpoint, 'https://www.workbuddy.example');
  const state = JSON.parse(fs.readFileSync(path.join(fx.stateDir, 'client-update-guard.json'), 'utf8'));
  assert.equal(state.targets.demo.enabled, true);
  assert.equal(state.targets.demo.originalEndpoint, 'https://www.workbuddy.example');

  const guard2 = createClientUpdateGuard({ stateDir: fx.stateDir, targets: fx.targets });
  guard2.resume();
  fs.writeFileSync(fx.file, JSON.stringify({ endpoint: 'https://www.workbuddy.example' }));
  assert.equal(JSON.parse(fs.readFileSync(fx.file, 'utf8')).endpoint, 'https://www.workbuddy.example');
  guard2.resume();
  assert.equal(JSON.parse(fs.readFileSync(fx.file, 'utf8')).endpoint, HOOK_ENDPOINT, 'client write-back is re-hooked on resume');
  guard2.stop();
});

test('disable restores the original endpoint and clears state', t => {
  const fx = fixture(t);
  const guard = createClientUpdateGuard({ stateDir: fx.stateDir, targets: fx.targets });
  guard.setEnabled('demo', true);
  const targets = guard.setEnabled('demo', false);
  assert.equal(targets[0].enabled, false);
  assert.equal(JSON.parse(fs.readFileSync(fx.file, 'utf8')).endpoint, 'https://www.workbuddy.example');
  const state = JSON.parse(fs.readFileSync(path.join(fx.stateDir, 'client-update-guard.json'), 'utf8'));
  assert.equal(state.targets.demo, undefined);
});

test('enable fails for a client that never wrote an endpoint cache', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-update-guard-empty-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const targets = [{ key: 'demo', name: 'Demo', dataRoot: path.join(root, 'client') }];
  const guard = createClientUpdateGuard({ stateDir: path.join(root, 'state'), targets });
  assert.throws(() => guard.setEnabled('demo', true), /更新端点缓存/);
  assert.throws(() => guard.setEnabled('unknown', true), /未知/);
});

test('daemon routes expose the guard and quota anchor with safe defaults', () => {
  const daemon = fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8');
  assert.match(daemon, /const \{ createClientUpdateGuard \} = require\('\.\/client-update-guard\.js'\);/);
  assert.match(daemon, /if \(req\.method === 'GET' && p === '\/api\/client-update-guard'\)/);
  assert.match(daemon, /if \(req\.method === 'POST' && p === '\/api\/client-update-guard'\)/);
  assert.match(daemon, /CLIENT_UPDATE_GUARD\.resume\(\)/);
  assert.match(daemon, /if \(req\.method === 'GET' && p === '\/api\/quota-anchor'\)/);
  assert.match(daemon, /if \(req\.method === 'POST' && p === '\/api\/quota-anchor'\)/);
  assert.match(daemon, /quotaAnchor: quotaAnchorSnapshot\(\)/);
  assert.match(daemon, /const QUOTA_ANCHOR_DUE_WINDOW_MS = 5 \* 60 \* 1000;/);
  assert.match(daemon, /normalizeQuotaAnchorTime\(ns\.time\) \|\| '08:00'/);
  assert.doesNotMatch(daemon, /HOOK_ENDPOINT: '\s*$/, 'hook endpoint must not be empty');
});

test('panel exposes update-guard rows and quota-anchor card with i18n and deduped due toast', () => {
  const inject = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
  assert.match(inject, /id="wbs-update-guard-card"/);
  assert.match(inject, /id="wbs-update-guard-list"/);
  assert.match(inject, /api\('\/api\/client-update-guard'/);
  assert.match(inject, /'已拦截更新检查，原更新源已备份': '/);
  assert.match(inject, /'已禁用客户端自动更新': '/);
  assert.match(inject, /id="wbs-quota-anchor-enabled"/);
  assert.match(inject, /id="wbs-quota-anchor-time"/);
  assert.match(inject, /api\('\/api\/quota-anchor'/);
  assert.match(inject, /'免费模型额度是 24 小时滚动窗口：几点把额度用满，第二天几点恢复。设置目标恢复时刻，到点提醒你用满额度，让新额度固定落在想要的时间': '/);
  assert.match(inject, /'额度窗口锚定：现在是': '/);
  assert.equal(inject.split("id=\"wbs-quota-anchor-enabled\"").length - 1, 1, 'single quota-anchor switch control');
  const toastBlock = inject.match(/if \(d\.quotaAnchor && d\.quotaAnchor\.due\) \{[\s\S]{0,900}?\} catch \(_\) \{\}/);
  assert.ok(toastBlock, 'due toast is deduped per day via localStorage');
  assert.match(toastBlock[0], /localStorage\.getItem\(anchorKey\) !== today/);
});
