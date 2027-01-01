'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createClientUpdateGuard, HOOK_ENDPOINT, targetKeyForProfile, PROFILE_TARGET_KEYS } = require('../scripts/client-update-guard.js');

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

test('each WorkDaddy profile only exposes its own client update target', t => {
  assert.deepEqual(PROFILE_TARGET_KEYS, {
    'workbuddy-cn': 'workbuddy',
    'workbuddy-ai': 'workbuddy-ai',
    'codebuddy-cn': 'codebuddy',
    'codebuddy-intl': 'codebuddy',
  });
  for (const profileId of Object.keys(PROFILE_TARGET_KEYS)) {
    assert.equal(targetKeyForProfile(profileId), PROFILE_TARGET_KEYS[profileId]);
  }
  assert.equal(targetKeyForProfile('unknown'), '');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-update-guard-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clientRoot = path.join(root, 'client');
  fs.mkdirSync(path.join(clientRoot, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(clientRoot, 'cache', 'update-endpoint.json'), JSON.stringify({ endpoint: 'https://www.workbuddy.example' }));
  const targets = [
    { key: 'workbuddy', name: 'CN', dataRoot: path.join(root, 'cn') },
    { key: 'workbuddy-ai', name: 'AI', dataRoot: clientRoot },
    { key: 'codebuddy', name: 'Code', dataRoot: path.join(root, 'code') },
  ];
  const aiGuard = createClientUpdateGuard({ stateDir: path.join(root, 'state-ai'), targets, profileId: 'workbuddy-ai' });
  const aiTargets = aiGuard.listTargets();
  assert.equal(aiTargets.length, 1);
  assert.equal(aiTargets[0].key, 'workbuddy-ai');
  assert.equal(aiTargets[0].installed, true);
  assert.throws(() => aiGuard.setEnabled('workbuddy', true), /未知的客户端更新目标/);
  assert.equal(aiGuard.setEnabled('workbuddy-ai', true)[0].currentEndpoint, HOOK_ENDPOINT);
  aiGuard.stop();
  const codeGuard = createClientUpdateGuard({ stateDir: path.join(root, 'state-code'), targets, profileId: 'codebuddy-intl' });
  assert.deepEqual(codeGuard.listTargets().map((item) => item.key), ['codebuddy']);
  codeGuard.stop();
  const unknownGuard = createClientUpdateGuard({ stateDir: path.join(root, 'state-unknown'), targets, profileId: 'unknown' });
  assert.deepEqual(unknownGuard.listTargets(), []);
  unknownGuard.stop();
});

test('orphaned hook endpoint is restored to default when state is missing', t => {
  const fx = fixture(t);
  const targets = [{ key: 'demo', name: 'Demo Client', dataRoot: fx.clientRoot, defaultEndpoint: 'https://www.workbuddy.example' }];
  fs.writeFileSync(fx.file, JSON.stringify({ endpoint: HOOK_ENDPOINT }));
  fs.mkdirSync(fx.stateDir, { recursive: true });
  fs.writeFileSync(path.join(fx.stateDir, 'client-update-guard.json'), JSON.stringify({ targets: {} }));
  const guard = createClientUpdateGuard({ stateDir: fx.stateDir, targets });
  guard.resume();
  assert.equal(JSON.parse(fs.readFileSync(fx.file, 'utf8')).endpoint, 'https://www.workbuddy.example', 'resume self-heals orphaned hook');
  guard.stop();
  fs.writeFileSync(fx.file, JSON.stringify({ endpoint: HOOK_ENDPOINT }));
  const guard2 = createClientUpdateGuard({ stateDir: fx.stateDir, targets });
  guard2.setEnabled('demo', false);
  assert.equal(JSON.parse(fs.readFileSync(fx.file, 'utf8')).endpoint, 'https://www.workbuddy.example', 'disable self-heals orphaned hook');
  guard2.stop();
});

test('daemon routes expose the guard and quota anchor with safe defaults', () => {
  const daemon = fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8');
  assert.match(daemon, /const \{ createClientUpdateGuard \} = require\('\.\/client-update-guard\.js'\);/);
  assert.match(daemon, /createClientUpdateGuard\(\{[\s\S]{0,160}?profileId: PROFILE\.id/);
  assert.match(daemon, /if \(req\.method === 'GET' && p === '\/api\/client-update-guard'\)/);
  assert.match(daemon, /if \(req\.method === 'POST' && p === '\/api\/client-update-guard'\)/);
  assert.match(daemon, /CLIENT_UPDATE_GUARD\.resume\(\)/);
  assert.match(daemon, /if \(req\.method === 'GET' && p === '\/api\/quota-anchor'\)/);
  assert.match(daemon, /if \(req\.method === 'POST' && p === '\/api\/quota-anchor'\)/);
  assert.match(daemon, /quotaAnchor: quotaAnchorSnapshot\(\)/);
  assert.match(daemon, /async function runQuotaAnchorAutoSend\(/);
  assert.match(daemon, /async function sendQuotaAnchorPing\(modelId\)/);
  assert.match(daemon, /lastAutoSentDay/);
  assert.match(daemon, /setInterval\(\(\) => \{ runQuotaAnchorAutoSend\(\)/);
  assert.match(daemon, /const QUOTA_ANCHOR_DUE_WINDOW_MS = 5 \* 60 \* 1000;/);
  assert.match(daemon, /normalizeQuotaAnchorTime\(ns\.time\) \|\| '08:00'/);
  assert.doesNotMatch(daemon, /HOOK_ENDPOINT: '\s*$/, 'hook endpoint must not be empty');
});

test('panel exposes a single disable-update switch and quota-anchor card with i18n and deduped due toast', () => {
  const inject = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
  assert.match(inject, /id="wbs-update-guard-card"/);
  assert.match(inject, /class="wbs-pcard wbs-fab-settings" id="wbs-update-guard-card"/);
  assert.match(inject, /class="wbs-pcard wbs-fab-settings" id="wbs-quota-anchor-card"/);
  assert.match(inject, /id="wbs-update-guard-enabled"/);
  assert.doesNotMatch(inject, /id="wbs-update-guard-list"/, 'only the current client switch is shown, not a multi-client list');
  assert.match(inject, /'禁用更新': 'Disable updates'/);
  assert.match(inject, /'阻止客户端自动更新，不影响登录与对话': '/);
  assert.match(inject, /api\('\/api\/client-update-guard'/);
  assert.match(inject, /'已禁用客户端自动更新': '/);
  assert.match(inject, /id="wbs-quota-anchor-enabled"/);
  assert.match(inject, /id="wbs-quota-anchor-time"/);
  assert.match(inject, /api\('\/api\/quota-anchor'/);
  assert.match(inject, /'免费模型额度按 24 小时固定窗口重置：到目标时刻会自动用已恢复满额的免费模型发送一条最小消息开启新窗口，让重置时间固定在这个时刻。仅发送一条极小消息用于开启窗口': '/);
  assert.match(inject, /'额度重置锚点：已自动用': '/);
  assert.match(inject, /'额度重置锚点自动发送失败：': '/);
  assert.equal(inject.split("id=\"wbs-quota-anchor-enabled\"").length - 1, 1, 'single quota-anchor switch control');
  const reminderBlock = inject.match(/function checkQuotaAnchorReminder\(\) \{[\s\S]{0,1400}?\} catch \(_\) \{\}/);
  assert.ok(reminderBlock, 'quota-anchor reminder is polled independently of model-quota');
  assert.match(reminderBlock[0], /api\('\/api\/quota-anchor'\)/);
  assert.match(reminderBlock[0], /localStorage\.getItem\(anchorKey\) === today/);
  assert.match(inject, /var quotaAnchorTimer = setInterval\(checkQuotaAnchorReminder, 30000\);/);
  assert.match(inject, /html\[data-wbs-hide-msg-nags="1"\] \.msg-center-bell-btn \.msg-center-badge/);
  assert.match(inject, /html\[data-wbs-hide-msg-nags="1"\] \.msg-center-bell-btn \.msg-center-dot/);
});

test('panel time inputs use one shared custom time picker UI', () => {
  const inject = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');
  assert.match(inject, /function createWbsTimePickerEnhancer\(\)/);
  assert.match(inject, /var timePickerEnhancer = createWbsTimePickerEnhancer\(\);/);
  assert.match(inject, /\.wbs-timepicker-popover\{/);
  assert.match(inject, /\.wbs-timepicker-trigger\{/);
  assert.match(inject, /wbs-timepicker-now/);
  assert.match(inject, /wbs-timepicker-confirm/);
  assert.match(inject, /'此刻': '/);
  assert.match(inject, /'选择小时': '/);
  assert.match(inject, /'选择分钟': '/);
  assert.equal(inject.split('class="wbs-timepicker-cell"').length - 1, 2, 'hour/minute cells are rendered by the shared picker');
});
