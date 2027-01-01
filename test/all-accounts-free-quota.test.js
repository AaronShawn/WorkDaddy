'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const quota = require('../scripts/model-quota.js');

const daemonSource = fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8');
const injectSource = fs.readFileSync(path.join(__dirname, '../scripts/inject.js'), 'utf8');

test('resolveAllAccounts returns official free quota for every local account including signed-out ones', async () => {
  const catalog = {
    productFeaturesConfig: {
      ModelRateLimitCap: { lines: [{ freeId: 'hy4.1-flash' }, { freeId: 'hy4flash-free' }] },
    },
    models: [],
  };
  const progressByToken = {
    'token-current': [{ model: 'hy4.1-flash', percent: 13, reset_at: 1798533179 }],
    'token-other': [{ model: 'hy4.1-flash', percent: 62, reset_at: 1798534427 }],
    'token-broken': null,
  };
  const originalFetch = global.fetch;
  const seenAuth = [];
  try {
    global.fetch = async (url, options) => {
      seenAuth.push(options.headers.authorization);
      const token = String(options.headers.authorization || '').replace(/^Bearer /, '');
      if (url.endsWith('/progress')) {
        if (progressByToken[token] === null) throw new Error('额度进度接口 HTTP 401');
        return { ok: true, json: async () => ({ code: 0, data: { models: progressByToken[token] || [] } }) };
      }
      return { ok: true, json: async () => ({ code: 0, data: catalog }) };
    };
    const service = quota.createModelQuotaService({
      PROFILE: { id: 'workbuddy-cn', apiHost: 'https://fixture.invalid' },
      CREDIT_USAGE_STORE: {},
      log: () => {},
      currentUid: () => 'u-current',
      readAccountToken: async (uid) => uid === 'u-current' ? 'token-current' : '',
      readAnyAccountToken: async (uid) => ({
        'u-current': 'token-current',
        'u-other': 'token-other',
        'u-broken': 'token-broken',
      }[uid] || ''),
      listAccounts: () => [{ uid: 'u-current' }, { uid: 'u-other' }, { uid: 'u-broken' }, { uid: 'u-no-token' }],
    });
    const result = await service.resolveAllAccounts();
    assert.equal(result.accounts.length, 4);
    const byUid = Object.fromEntries(result.accounts.map((item) => [item.uid, item]));
    assert.equal(byUid['u-current'].models[0].remainPercent, 87);
    assert.equal(byUid['u-current'].models[0].resetAt, 1798533179000);
    assert.equal(byUid['u-other'].models[0].remainPercent, 38);
    assert.equal(byUid['u-other'].error, '');
    assert.deepEqual(byUid['u-broken'].models, [], 'a failing account does not block other accounts');
    assert.equal(byUid['u-no-token'].error, '账号凭据不可用');
    assert.ok(seenAuth.includes('Bearer token-current'));
    assert.ok(seenAuth.includes('Bearer token-other'));
    assert.ok(seenAuth.includes('Bearer token-broken'));
  } finally {
    global.fetch = originalFetch;
  }
});

test('daemon reads signed-out account tokens from encrypted backup without changing current-account-only quota lookup', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-quota-backup-'));
  try {
    const backupPath = path.join(dir, 'u-other.info');
    fs.writeFileSync(backupPath, JSON.stringify({
      auth: { accessToken: 'backup-token' },
      account: { uid: 'u-other' },
    }), 'utf8');
    const ctx = {
      fs,
      PROFILE: { kind: 'workbuddy' },
      DATA_DIR: dir,
      cdp: { connected: true },
      readRendererAccountUid: async () => 'u-current',
      readLiveAuthSnapshot: (_, uid) => uid === 'u-current' ? { root: { auth: { accessToken: 'live-token' } } } : null,
      wdCompatAuthToken: (auth) => auth && auth.accessToken || '',
      wdCompatDecryptAuthJson: (json) => json,
      accountIdentity: (account) => account && account.uid || '',
      accountBackupFile: (uid) => path.join(dir, uid + '.info'),
    };
    vm.runInNewContext(
      daemonSource.slice(
        daemonSource.indexOf('async function readAccountTokenForQuota('),
        daemonSource.indexOf('async function quotaTokenScanBase('),
      ),
      ctx,
    );
    await Promise.all([
      ctx.readAccountTokenForQuota('u-current').then((token) => assert.equal(token, 'live-token')),
      ctx.readAccountTokenForQuota('u-other').then((token) => assert.equal(token, '')),
      ctx.readAnyAccountBackupTokenForQuota('u-current').then((token) => assert.equal(token, 'live-token')),
      ctx.readAnyAccountBackupTokenForQuota('u-other').then((token) => assert.equal(token, 'backup-token')),
      ctx.readAnyAccountBackupTokenForQuota('u-missing').then((token) => assert.equal(token, '')),
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('daemon exposes all-accounts free quota route and panel renders a per-account badge', () => {
  assert.match(daemonSource, /if \(req\.method === 'GET' && p === '\/api\/model-quota\/all'\)/);
  assert.match(daemonSource, /modelQuotaService\.resolveAllAccounts\(\)/);
  assert.match(daemonSource, /readAnyAccountToken: readAnyAccountBackupTokenForQuota/);
  assert.match(daemonSource, /const DAEMON_VERSION = '1\.17\.2';/);
  assert.match(injectSource, /api\('\/api\/model-quota\/all'\)/);
  assert.match(injectSource, /function freeQuotaBadgeHtml\(a\)/);
  assert.match(injectSource, /function freeQuotaPopoverHtml\(account\)/);
  assert.match(injectSource, /node\.classList\.contains\('wbs-free-quota'\)/);
  assert.match(injectSource, /\+ freeQuotaBadge \+ invalidAuthBadge/);
});
