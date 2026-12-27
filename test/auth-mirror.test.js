'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const lib = require('../scripts/lib.js');

// WorkBuddy 5.13+ 在 <dataRoot>/auth/<官方文件名> 另存一份自己的登录副本：
// 启动时读它、退出时用内存身份回写。只写扩展数据目录的官方固定文件时，
// 切号会表现为「面板已切换、重启客户端仍是旧账号」（issue #6）。
test('auth mirror targets cover the client-owned copy under dataRoot/auth', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-auth-mirror-'));
  try {
    fs.mkdirSync(path.join(root, 'auth'), { recursive: true });
    const profile = { kind: 'workbuddy', dataRoot: root };
    const target = path.join(root, 'public', 'workbuddy-desktop.info');
    assert.deepEqual(lib.authMirrorTargets(target, profile), [
      path.join(root, 'auth', 'workbuddy-desktop.info'),
    ]);
    // 客户端没有的目录绝不新建：客户端没这条路径时不镜像。
    fs.rmSync(path.join(root, 'auth'), { recursive: true, force: true });
    assert.deepEqual(lib.authMirrorTargets(target, profile), []);
    // CodeBuddy 系没有这条副本。
    assert.deepEqual(lib.authMirrorTargets(target, { kind: 'codebuddy', dataRoot: root }), []);
    // 目标本身就是镜像文件时不重复写。
    fs.mkdirSync(path.join(root, 'auth'), { recursive: true });
    assert.deepEqual(lib.authMirrorTargets(path.join(root, 'auth', 'workbuddy-desktop.info'), profile), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('daemon re-applies the pending switch after quitting and before relaunching', () => {
  const daemon = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'daemon.js'), 'utf8');
  assert.match(daemon, /let pendingSwitchUid = '';/);
  assert.match(daemon, /pendingSwitchUid = String\(acct\.uid\);/);
  const route = daemon.indexOf("p === '/api/client/relaunch'");
  assert.ok(route > 0, '一键重启路由必须存在');
  const quit = daemon.indexOf('await quitWorkBuddy();', route);
  const reapply = daemon.indexOf('await switchTo(DATA_DIR, uid, log);', route);
  const launch = daemon.indexOf('await relaunchWorkBuddy();', route);
  assert.ok(quit > route, '必须先退出客户端');
  assert.ok(reapply > quit, '客户端退出之后才能重写登录文件');
  assert.ok(launch > reapply, '重写完成后才启动新进程');
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-auth-mirror-state-'));
  const platform = os.platform();
  const authDir = platform === 'win32'
    ? path.join(root, 'AppData', 'Local', 'CodeBuddyExtension', 'Data', 'Public', 'auth')
    : platform === 'linux'
      ? path.join(root, '.local', 'share', 'CodeBuddyExtension', 'Data', 'Public', 'auth')
      : path.join(root, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', 'auth');
  const mirrorDir = path.join(root, '.workbuddy', 'auth');
  const dataDir = path.join(root, 'WorkDaddy');
  fs.mkdirSync(authDir, { recursive: true });
  fs.mkdirSync(mirrorDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  return { root, authDir, mirrorDir, dataDir };
}

function auth(uid, lastRefreshTime = 1) {
  const payload = Buffer.from(JSON.stringify({ iss: 'https://www.workbuddy.cn/auth/realms/copilot' }), 'utf8').toString('base64url');
  return {
    account: { uid, nickname: uid, lastLogin: true },
    auth: { accessToken: `header.${payload}.signature`, domain: 'www.workbuddy.cn', lastRefreshTime },
  };
}

function run(root, dataDir, code, development = false) {
  const script = `const lib=require(${JSON.stringify(path.join(__dirname, '..', 'scripts', 'lib.js'))}); ${development ? 'lib.setWorkBuddyAuthMode(true);' : ''} ${code}`;
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    APPDATA: path.join(root, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(root, 'AppData', 'Local'),
    XDG_DATA_HOME: path.join(root, '.local', 'share'),
    XDG_CONFIG_HOME: path.join(root, '.config'),
    WBSWITCH_PROFILE: 'workbuddy-cn',
    WBSWITCH_DATA_DIR: dataDir,
  };
  // 宿主 WorkBuddy 进程会把真实数据目录注入 WORKBUDDY_CONFIG_DIR / CODEBUDDY_CONFIG_DIR，
  // profiles.resolveWorkBuddyDataRoot 采信它后 dataRoot 会指回真实 ~/.workbuddy；此时
  // switchTo 写入的 5.13 auth 镜像会落到真实 ~/.workbuddy/auth/workbuddy-desktop.info，
  // 用测试 uid（如 target）顶掉真实登录态（issue #23）。隔离子进程必须清掉这些宿主变量。
  delete env.WORKBUDDY_CONFIG_DIR;
  delete env.CODEBUDDY_CONFIG_DIR;
  delete env.WORKBUDDY_DATA_FOLDER_NAME;
  delete env.WBSWITCH_AUTH_FILE;
  delete env.WBSWITCH_CDP_PORT;
  delete env.CODEBUDDY_AUTH_FILE_PATH;
  const result = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout || 'null');
}

test('5.13 mirror auth is authoritative for current account, backup and logout', () => {
  const f = fixture();
  try {
    const legacyFile = path.join(f.authDir, 'workbuddy-desktop.info');
    const mirrorFile = path.join(f.mirrorDir, 'workbuddy-desktop.info');
    // 旧扩展目录里还有另一插件（CodeBuddy IDE）的 .info，不能冒充 WorkBuddy 当前账号。
    fs.writeFileSync(path.join(f.authDir, 'Tencent-Cloud.genie-ide-cn@codebuddycn.info'), JSON.stringify(auth('ide-account', 5)));
    fs.writeFileSync(legacyFile, JSON.stringify(auth('legacy-account', 1)));
    fs.writeFileSync(mirrorFile, JSON.stringify(auth('mirror-account', 9)));

    const current = run(f.root, f.dataDir, 'const r=lib.resolveCurrentAuth(); process.stdout.write(JSON.stringify({file:r.file,uid:r.record&&r.record.uid,ambiguous:r.ambiguous}))');
    assert.equal(current.file, mirrorFile);
    assert.equal(current.uid, 'mirror-account');
    assert.equal(current.ambiguous, false);

    const backed = run(f.root, f.dataDir, 'const r=lib.backupCurrent(process.env.WBSWITCH_DATA_DIR); process.stdout.write(JSON.stringify({uid:r.uid,backedUp:r.backedUp}))');
    assert.equal(backed.uid, 'mirror-account');
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.dataDir, 'accounts', 'mirror-account.info'), 'utf8')).account.uid, 'mirror-account');

    // 5.13 主动退出（含会话过期）会在镜像旁写 .logged-out；残留旧目录文件不应让
    // WorkDaddy 误以为仍登录，且假退出重试必须能找到官方固定位置清理。
    fs.writeFileSync(mirrorFile + '.logged-out', 'logged-out');
    const loggedOut = run(f.root, f.dataDir, 'const r=lib.resolveCurrentAuth(); const o=lib.resolveLogoutAuth(); process.stdout.write(JSON.stringify({file:r.file,loggedOut:r.loggedOut,logout:o.file}))');
    assert.equal(loggedOut.file, null);
    assert.equal(loggedOut.loggedOut, true);
    assert.equal(loggedOut.logout, legacyFile);
    const backupWhileLoggedOut = run(f.root, f.dataDir, 'const r=lib.backupCurrent(process.env.WBSWITCH_DATA_DIR); process.stdout.write(JSON.stringify(r))');
    assert.equal(backupWhileLoggedOut.backedUp, 0);
    assert.equal(backupWhileLoggedOut.loggedOut, true);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test('switching retires both legacy and mirror logout markers and refreshes mirror bytes', () => {
  const f = fixture();
  try {
    const legacyFile = path.join(f.authDir, 'workbuddy-desktop.info');
    const mirrorFile = path.join(f.mirrorDir, 'workbuddy-desktop.info');
    fs.mkdirSync(path.join(f.dataDir, 'accounts'), { recursive: true });
    fs.writeFileSync(path.join(f.dataDir, 'accounts', 'target-account.info'), JSON.stringify(auth('target-account', 2)));
    fs.writeFileSync(legacyFile, JSON.stringify(auth('old-account', 1)));
    fs.writeFileSync(mirrorFile, JSON.stringify(auth('old-account', 1)));
    fs.writeFileSync(legacyFile + '.logged-out', 'old-marker');
    fs.writeFileSync(mirrorFile + '.logged-out', 'old-marker');
    const switched = run(f.root, f.dataDir, 'const r=lib.switchTo(process.env.WBSWITCH_DATA_DIR,"target-account"); process.stdout.write(JSON.stringify({uid:r.uid,authFile:r.authFile,authMirrors:r.authMirrors}))');
    assert.equal(switched.uid, 'target-account');
    assert.equal(JSON.parse(fs.readFileSync(legacyFile, 'utf8')).account.uid, 'target-account');
    assert.equal(JSON.parse(fs.readFileSync(mirrorFile, 'utf8')).account.uid, 'target-account');
    assert.equal(fs.existsSync(legacyFile + '.logged-out'), false);
    assert.equal(fs.existsSync(mirrorFile + '.logged-out'), false);
    const current = run(f.root, f.dataDir, 'const r=lib.resolveCurrentAuth(); process.stdout.write(JSON.stringify({file:r.file,uid:r.record&&r.record.uid}))');
    assert.equal(current.file, mirrorFile);
    assert.equal(current.uid, 'target-account');
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test('logout marker helpers cover the mirror copy', () => {
  const f = fixture();
  try {
    const legacyFile = path.join(f.authDir, 'workbuddy-desktop.info');
    const mirrorFile = path.join(f.mirrorDir, 'workbuddy-desktop.info');
    fs.writeFileSync(mirrorFile, JSON.stringify(auth('mirror-account')));
    const written = run(f.root, f.dataDir, `const p=${JSON.stringify(mirrorFile)}; lib.writeLogoutMarker(p, 'now'); process.stdout.write(JSON.stringify(lib.authStoragePaths(${JSON.stringify(legacyFile)}).filter((f)=>require('fs').existsSync(f+'.logged-out'))))`);
    assert.deepEqual(written, [mirrorFile]);
    const retired = run(f.root, f.dataDir, `const p=${JSON.stringify(legacyFile)}; const removed=lib.retireLogoutMarker(()=>{}, p); process.stdout.write(JSON.stringify({removed,left:require('fs').existsSync(${JSON.stringify(mirrorFile + '.logged-out')})}))`);
    assert.equal(retired.removed, true);
    assert.equal(retired.left, false);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test('WorkBuddy 5.14.1 uses only the launched auth id across login, refresh, switch and logout', t => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const normal = path.join(f.mirrorDir, 'workbuddy-desktop.info');
  const dev = path.join(f.mirrorDir, 'workbuddy-desktop-dev.info');
  const backup = path.join(f.dataDir, 'accounts', 'active.info');
  const put = (file, uid, time) => fs.writeFileSync(file, JSON.stringify(auth(uid, time)));
  const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const execute = (code, development = true) => run(f.root, f.dataDir, code, development);
  const who = 'process.stdout.write(JSON.stringify(lib.resolveCurrentAuth().record?.uid || null))';
  const sync = 'lib.backupCurrent(process.env.WBSWITCH_DATA_DIR)';
  fs.mkdirSync(path.dirname(backup));
  put(backup, 'active', 1);
  put(dev, 'active', 7);
  put(normal, 'other', 9);
  put(path.join(f.authDir, 'workbuddy-desktop.info'), 'legacy', 10);
  assert.equal(execute(who), 'active');
  assert.equal(execute(who, false), 'other');
  fs.writeFileSync(normal + '.logged-out', 'normal');
  assert.equal(execute(who), 'active');
  execute(sync);
  assert.equal(read(backup).auth.lastRefreshTime, 7);
  assert.equal(fs.existsSync(path.join(f.dataDir, 'accounts', 'other.info')), false);
  assert.equal(execute('process.stdout.write(JSON.stringify(lib.resolveLogoutAuth().file))'), dev);
  assert.match(execute("try { lib.deleteAccount(process.env.WBSWITCH_DATA_DIR, 'active') } catch(e) { console.log(JSON.stringify(e.message)) }"), /不能删除当前/);
  execute("const s=lib.readLiveAuthSnapshot('', 'active'); s.root.auth.lastRefreshTime=8; lib.writeLiveAuthSnapshot('', 'active', s, s.root)");
  assert.equal(read(dev).auth.lastRefreshTime, 8);
  fs.writeFileSync(dev + '.logged-out', 'dev');
  assert.equal(execute(who), null);
  fs.unlinkSync(dev);
  put(path.join(f.dataDir, 'accounts', 'target.info'), 'target', 8);
  fs.writeFileSync(path.join(f.dataDir, 'meta.json'), JSON.stringify({ accounts: { target: { uid: 'target', authFileName: path.basename(normal) } } }));
  execute("lib.switchTo(process.env.WBSWITCH_DATA_DIR, 'target')");
  assert.equal(execute(who), 'target');
  assert.equal(read(path.join(f.dataDir, 'meta.json')).accounts.target.authFileName, path.basename(dev));
  assert.equal(fs.existsSync(dev + '.logged-out'), false);
  assert.equal(fs.readFileSync(normal + '.logged-out', 'utf8'), 'normal');
  assert.equal(read(normal).account.uid, 'other');
  execute("lib.deleteAccount(process.env.WBSWITCH_DATA_DIR, 'other')");
  assert.equal(read(normal).account.uid, 'other');
});

test('a missing, invalid or logged-out client slot never falls through to its sibling', t => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const dev = path.join(f.mirrorDir, 'workbuddy-desktop-dev.info');
  const normal = path.join(f.mirrorDir, 'workbuddy-desktop.info');
  const who = 'console.log(JSON.stringify(lib.resolveCurrentAuth().record?.uid || null))';
  fs.writeFileSync(dev, JSON.stringify(auth('dev-only')));
  assert.equal(run(f.root, f.dataDir, who), null);
  fs.writeFileSync(normal, JSON.stringify(auth('prod-only')));
  fs.writeFileSync(dev, '{');
  assert.equal(run(f.root, f.dataDir, who, true), null);
  fs.unlinkSync(dev);
  assert.equal(run(f.root, f.dataDir, who, true), null);
  fs.writeFileSync(dev, JSON.stringify(auth('dev-only')));
  const changed = run(f.root, f.dataDir, "const s=lib.readLiveAuthSnapshot('', 'dev-only'); lib.setWorkBuddyAuthMode(false); console.log(JSON.stringify(lib.writeLiveAuthSnapshot('', 'dev-only', s, s.root).changed))", true);
  assert.equal(changed, true);
});

test('migration markers prevent resurrecting an old extension login and a switch creates the official directory', t => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const name = 'workbuddy-desktop-dev.info';
  const dev = path.join(f.mirrorDir, name);
  const old = path.join(f.authDir, name);
  fs.writeFileSync(old, JSON.stringify(auth('archived')));
  fs.writeFileSync(dev + '.migrated', 'done');
  assert.equal(run(f.root, f.dataDir, 'console.log(JSON.stringify(lib.currentAuthFile()))', true), null);
  fs.rmSync(f.mirrorDir, { recursive: true });
  fs.mkdirSync(path.join(f.dataDir, 'accounts'));
  fs.writeFileSync(path.join(f.dataDir, 'accounts', 'next.info'), JSON.stringify(auth('next')));
  run(f.root, f.dataDir, "lib.switchTo(process.env.WBSWITCH_DATA_DIR, 'next')", true);
  assert.equal(JSON.parse(fs.readFileSync(dev)).account.uid, 'next');
  assert.equal(fs.readFileSync(dev, 'utf8'), fs.readFileSync(old, 'utf8'));
});

test('the daemon and launcher agree on the client authentication id for managed and direct starts', () => {
  const source = fs.readFileSync(path.join(__dirname, '../scripts/daemon.js'), 'utf8');
  const launch = require('../scripts/workbuddy-launch-env.js');
  const { PROFILES } = require('../scripts/profiles.js');
  const start = source.indexOf('function selectWorkBuddyAuthMode(');
  const end = source.indexOf('const UI_PORT_FILE', start);
  for (const [id, exe] of [['workbuddy-cn', 'WorkBuddy'], ['workbuddy-ai', 'WorkBuddyAI']]) {
    const profile = PROFILES[id];
    const binary = 'C:/Apps/versions/5.14.1/' + exe + '-app.exe';
    let mode;
    const context = {
      PROFILE: profile, IS_WIN: true, CDP_PORT_HINT: 9222,
      resolveOfficialWindowsBinary: () => ({ binary }),
      workBuddyAuthMode: (...args) => launch.workBuddyAuthMode(...args, 'win32'),
      setWorkBuddyAuthMode: value => { mode = value; },
    };
    require('node:vm').runInNewContext(source.slice(start, end), context);
    assert.equal(mode, true);
    context.selectWorkBuddyAuthMode(null, binary);
    assert.equal(mode, false);
    context.selectWorkBuddyAuthMode(9222, binary.replace('5.14.1', '5.14.0'));
    assert.equal(mode, null);
  }
});

test('standalone account commands follow the same profile, even when the active login file is missing', t => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(f.mirrorDir, 'workbuddy-desktop.info'), JSON.stringify(auth('direct')));
  const dev = path.join(f.mirrorDir, 'workbuddy-desktop-dev.info');
  fs.writeFileSync(dev, JSON.stringify(auth('managed')));
  fs.writeFileSync(path.join(f.dataDir, 'ui-port.json'), JSON.stringify({ profileId: 'workbuddy-cn', port: 47832 }));
  const check = (developmentAuth, id = 'workbuddy-cn') => run(f.root, f.dataDir, [
    'global.fetch = async (url, opts) => {',
    '  if (url !== "http://127.0.0.1:47832/api/status" || opts.headers || opts.redirect !== "error") throw Error();',
    '  return { ok: true, json: async () => (' + JSON.stringify({ok: true, profile: { id }, client: { developmentAuth }}) + ') };',
    '};',
    'lib.prepareCliAuth().then(() => console.log(JSON.stringify(lib.resolveCurrentAuth().record?.uid || null)), () => console.log(JSON.stringify("refused")));',
  ].join('\n'));
  assert.equal(check(true), 'managed');
  assert.equal(check(false), 'direct');
  assert.equal(check(true, 'workbuddy-ai'), 'refused');
  fs.unlinkSync(dev);
  fs.writeFileSync(dev + '.logged-out', 'logout');
  assert.equal(check(true), null);
});
