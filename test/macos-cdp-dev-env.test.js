'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, 'scripts', file), 'utf8');

test('macOS launchers enable development CDP env only for WorkBuddy CN/AI 5.14.1+', () => {
  const build = read('build-mac-dmg.sh');
  const relaunch = read('relaunch-with-cdp.sh');
  for (const source of [build, relaunch]) {
    assert.match(source, /workbuddy-cn\|workbuddy-ai\)/);
    assert.match(source, /CFBundleShortVersionString/);
    assert.match(source, /NODE_ENV=development/);
    assert.match(source, /CODEBUDDY_AUTH_FILE_PATH/);
    assert.match(source, /workbuddy-desktop-ai-dev\.info/);
    assert.match(source, /workbuddy-desktop-dev\.info/);
    assert.match(source, /\[ "\$major" -gt 5 \] 2>\/dev\/null && return 0/);
    assert.match(source, /\[ "\$minor" -gt 14 \] 2>\/dev\/null && return 0/);
    assert.match(source, /\[ "\$patch" -ge 1 \] 2>\/dev\/null/);
  }
  assert.match(build, /--env NODE_ENV=development/);
  assert.match(build, /launch_block\.subn/);
  assert.match(relaunch, /nohup env NODE_ENV=development CODEBUDDY_AUTH_FILE_PATH="\$DEV_AUTH_PATH" "\$APP_BIN" "\$\{LAUNCH_ARGS\[@\]\}"/);
  assert.match(relaunch, /cp "\$src" "\$dev_auth"/);
});

test('daemon and CLI select the development auth file on macOS WorkBuddy 5.14.1+', () => {
  const daemon = read('daemon.js');
  assert.match(daemon, /if \(IS_MAC\) \{\s*const target = binary \|\| PROFILE\.appPath \|\| '';\s*setWorkBuddyAuthMode\(workBuddyAuthMode\(PROFILE, target, port, 'darwin'\)\);/);
  assert.match(daemon, /getWorkBuddyLaunchEnv\(PROFILE, DATA_DIR, 'darwin', process\.env, \{ binary: WORKBUDDY_APP, cdpPort: port \}\)/);
  assert.match(daemon, /env: childEnv,/);
  assert.match(read('lib.js'), /if \(!IS_WIN && !IS_MAC && !hasDevState\) return;/);
});
