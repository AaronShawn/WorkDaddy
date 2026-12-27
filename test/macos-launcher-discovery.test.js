'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.join(__dirname, '..');
const buildScript = fs.readFileSync(path.join(repoRoot, 'scripts', 'build-mac-dmg.sh'), 'utf8');

function launcherPatchBlocks() {
  const blocks = [];
  const pattern = /python3 - "\$PACKAGE_APP\/Contents\/MacOS\/launcher"(?: "\$PACKAGE_APP_NAME")? <<'(PY|PYBRAND)'\n([\s\S]*?)\n\1\n/g;
  let match;
  while ((match = pattern.exec(buildScript))) {
    blocks.push({ tag: match[1], code: match[2] });
  }
  return blocks;
}

function runBlock(block, target, brand) {
  const args = block.tag === 'PYBRAND' ? ['-', target, brand] : ['-', target];
  const result = spawnSync('python3', args, { input: block.code, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

const STALE_LAUNCHER = `#!/usr/bin/env bash
set -uo pipefail
PROFILE="workbuddy-cn"
case "$PROFILE" in
  codebuddy-cn) APP_NAME="CodeBuddy CN"; APP_BIN="/Applications/CodeBuddy CN.app/Contents/MacOS/Electron"; DEFAULT_UI_PORT=47834; DEFAULT_DATA_DIR="$HOME/Library/Application Support/WorkDaddy/profiles/codebuddy-cn" ;;
  codebuddy-intl) APP_NAME="CodeBuddy"; APP_BIN="/Applications/CodeBuddy.app/Contents/MacOS/Electron"; DEFAULT_UI_PORT=47835; DEFAULT_DATA_DIR="$HOME/Library/Application Support/WorkDaddy/profiles/codebuddy-intl" ;;
  workbuddy-ai) APP_NAME="WorkBuddy AI"; APP_BIN="/Applications/WorkBuddy AI.app/Contents/MacOS/Electron"; DEFAULT_UI_PORT=47833 ;;
  *) PROFILE="workbuddy-cn"; APP_NAME="WorkBuddy"; APP_BIN="/Applications/WorkBuddy.app/Contents/MacOS/Electron"; DEFAULT_UI_PORT=47832 ;;
esac
discover_workdaddy_workbuddy_app() {
  local preferred="" candidate name
  local -a matches=()
  case "$PROFILE" in
    workbuddy-ai) preferred="/Applications/WorkBuddy AI.app" ;;
    workbuddy-cn) preferred="/Applications/WorkBuddy.app" ;;
    *) return 0 ;;
  esac
  if [ -x "$preferred/Contents/MacOS/Electron" ]; then matches+=("$preferred"); fi
  for candidate in /Applications/WorkBuddy*.app; do
    [ -x "$candidate/Contents/MacOS/Electron" ] || continue
    [ "$candidate" = "$preferred" ] && continue
    name="$(basename "$candidate" .app)"
    case "$PROFILE:$name" in
      workbuddy-ai:WorkBuddy|workbuddy-ai:WorkBuddy\\ CN|workbuddy-ai:CodeBuddy*) continue ;;
      workbuddy-ai:*) printf '%s' "$name" | grep -qi 'ai' || continue ;;
      workbuddy-cn:WorkBuddy\\ AI*|workbuddy-cn:WorkBuddyAI*|workbuddy-cn:CodeBuddy*) continue ;;
    esac
    matches+=("$candidate")
  done
  if [ "\${#matches[@]}" -eq 1 ]; then
    APP_BIN="\${matches[0]}/Contents/MacOS/Electron"
    APP_NAME="$(basename "\${matches[0]}" .app)"
    return 0
  fi
  APP_BIN=""
  APP_NAME=""
  APP_DISCOVERY_ERROR="未找到 \${PROFILE} 客户端"
  return 1
}
APP_DISCOVERY_ERROR=""
discover_workdaddy_workbuddy_app || true
cleanup_legacy() {
  [ "$PROFILE" = workbuddy-cn ] || return 0
  [ "$PROFILE" = workbuddy-cn ] || return 0
  [ "$PROFILE" = workbuddy-cn ] || return 0
  local legacy_plist legacy
}
if [ ! -x "$APP_BIN" ]; then
  echo "[$(date -u +%FT%TZ)] \${APP_DISCOVERY_ERROR:-未找到 WorkBuddy 应用}: APP_NAME=\${APP_NAME} APP_BIN=\${APP_BIN}"
  echo "[$(date -u +%FT%TZ)] \${APP_DISCOVERY_ERROR:-未找到 WorkBuddy 应用}: APP_NAME=\${APP_NAME} APP_BIN=\${APP_BIN}"
  notify "WorkDaddy" "未找到 WorkBuddy 应用，启动失败"
  exit 1
fi
`;

test('macOS package build replaces a stale discovery function instead of keeping the old filter rules', () => {
  const discoveryBlock = launcherPatchBlocks().find((block) => block.code.includes('discover_workdaddy_workbuddy_app() {'));
  assert.ok(discoveryBlock, 'missing discovery patch block');
  assert.match(buildScript, /discovery_pattern\.search\(source\)/);
  assert.match(buildScript, /discovery_pattern\.sub\(/);
  assert.doesNotMatch(buildScript, /if marker not in source:/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-discovery-'));
  const launcher = path.join(dir, 'launcher');
  fs.writeFileSync(launcher, STALE_LAUNCHER);
  runBlock(discoveryBlock, launcher);

  const patched = fs.readFileSync(launcher, 'utf8');
  assert.match(patched, /workbuddy-cn:WorkBuddy\\ AI\*\|workbuddy-cn:WorkBuddyAI\*\|workbuddy-cn:CodeBuddy\*\|workbuddy-cn:WorkBuddy\\ Code\*\) continue ;;/);
  assert.match(patched, /workbuddy-ai:WorkBuddy\|workbuddy-ai:WorkBuddy\\ CN\|workbuddy-ai:CodeBuddy\*\|workbuddy-ai:WorkBuddy\\ Code\*\) continue ;;/);
  assert.equal((patched.match(/^  \[ "\$PROFILE" = workbuddy-cn \] \|\| return 0$/gm) || []).length, 1);
  assert.equal((patched.match(/APP_DISCOVERY_ERROR:-未找到 WorkBuddy 应用\}: APP_NAME=/g) || []).length, 1);

  // 再次运行同一补丁不应重新引入重复行或嵌套回退。
  runBlock(discoveryBlock, launcher);
  assert.equal(fs.readFileSync(launcher, 'utf8'), patched);

  const syntax = spawnSync('bash', ['-n', launcher], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('patched macOS discovery selects only the domestic WorkBuddy app when WorkBuddy Code is also installed', () => {
  const discoveryBlock = launcherPatchBlocks().find((block) => block.code.includes('discover_workdaddy_workbuddy_app() {'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-discovery-run-'));
  const launcher = path.join(dir, 'launcher');
  fs.writeFileSync(launcher, STALE_LAUNCHER);
  runBlock(discoveryBlock, launcher);

  const apps = path.join(dir, 'apps');
  for (const name of ['WorkBuddy.app', 'WorkBuddy Code.app', 'WorkBuddy AI.app']) {
    const electron = path.join(apps, name, 'Contents', 'MacOS', 'Electron');
    fs.mkdirSync(path.dirname(electron), { recursive: true });
    fs.writeFileSync(electron, '#!/bin/sh\n');
    fs.chmodSync(electron, 0o755);
  }
  const text = fs.readFileSync(launcher, 'utf8');
  const start = text.indexOf('discover_workdaddy_workbuddy_app() {');
  const end = text.indexOf('discover_workdaddy_workbuddy_app || true') + 'discover_workdaddy_workbuddy_app || true'.length;
  const fn = text.slice(start, end).replaceAll('/Applications/WorkBuddy', '"$FAKE_APPS"/WorkBuddy');
  const script = path.join(dir, 'discovery.sh');
  fs.writeFileSync(script, fn + '\n');

  const run = (profile) => {
    const result = spawnSync('bash', ['-c', 'source "$1"; printf "%s\\n%s\\n%s" "$APP_NAME" "$APP_BIN" "$APP_DISCOVERY_ERROR"', '_', script], {
      encoding: 'utf8',
      env: { ...process.env, PROFILE: profile, FAKE_APPS: apps },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.split('\n');
  };

  const [cnName, cnBin, cnError] = run('workbuddy-cn');
  assert.equal(cnName, 'WorkBuddy');
  assert.equal(cnBin, path.join(apps, 'WorkBuddy.app', 'Contents', 'MacOS', 'Electron'));
  assert.equal(cnError, '');

  const [aiName, aiBin, aiError] = run('workbuddy-ai');
  assert.equal(aiName, 'WorkBuddy AI');
  assert.equal(aiBin, path.join(apps, 'WorkBuddy AI.app', 'Contents', 'MacOS', 'Electron'));
  assert.equal(aiError, '');
});

test('macOS package build collapses duplicated CodeBuddy fallback chains in reused shells', () => {
  const renameBlock = launcherPatchBlocks().find((block) => block.code.includes('DEFAULT_UI_PORT=47834') && block.code.includes('re.subn'));
  assert.ok(renameBlock, 'missing CodeBuddy rename patch block');
  const nested = 'APP_NAME="WorkBuddy Code CN"; APP_BIN="/Applications/WorkBuddy Code CN.app/Contents/MacOS/Electron"; if [ ! -x "$APP_BIN" ]; then APP_NAME="WorkBuddy Code CN"; APP_BIN="/Applications/WorkBuddy Code CN.app/Contents/MacOS/Electron"; if [ ! -x "$APP_BIN" ]; then APP_NAME="CodeBuddy CN"; APP_BIN="/Applications/CodeBuddy CN.app/Contents/MacOS/Electron"; fi; fi';
  const fixture = [
    'case "$PROFILE" in',
    `  codebuddy-cn) ${nested}; DEFAULT_UI_PORT=47834; DEFAULT_DATA_DIR="$HOME/x" ;;`,
    '  codebuddy-intl) APP_NAME="CodeBuddy"; APP_BIN="/Applications/CodeBuddy.app/Contents/MacOS/Electron"; DEFAULT_UI_PORT=47835; DEFAULT_DATA_DIR="$HOME/y" ;;',
    'esac',
    '',
  ].join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-codebuddy-'));
  const launcher = path.join(dir, 'launcher');
  fs.writeFileSync(launcher, fixture);
  runBlock(renameBlock, launcher);
  runBlock(renameBlock, launcher);
  const patched = fs.readFileSync(launcher, 'utf8');
  assert.equal((patched.match(/if \[ ! -x "\$APP_BIN" \]; then APP_NAME="CodeBuddy CN"/g) || []).length, 1);
  assert.equal((patched.match(/if \[ ! -x "\$APP_BIN" \]; then APP_NAME="CodeBuddy";/g) || []).length, 1);
  assert.match(patched, /codebuddy-cn\) APP_NAME="WorkBuddy Code CN"; APP_BIN="\/Applications\/WorkBuddy Code CN\.app\/Contents\/MacOS\/Electron"; if \[ ! -x "\$APP_BIN" \]; then APP_NAME="CodeBuddy CN"; APP_BIN="\/Applications\/CodeBuddy CN\.app\/Contents\/MacOS\/Electron"; fi; DEFAULT_UI_PORT=47834;/);
});

test('macOS package brand patch inserts the node:sqlite guard only once', () => {
  const brandBlock = launcherPatchBlocks().find((block) => block.tag === 'PYBRAND');
  assert.ok(brandBlock, 'missing PYBRAND patch block');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-brand-'));
  const launcher = path.join(dir, 'launcher');
  fs.writeFileSync(launcher, '# VPC/便携版可把 app 路径写到数据目录的 workbuddy-target.json；环境变量优先。\nnotify "WorkDaddy" "x"\n');
  runBlock(brandBlock, launcher, 'WorkDaddy Code CN');
  runBlock(brandBlock, launcher, 'WorkDaddy Code CN');
  const patched = fs.readFileSync(launcher, 'utf8');
  assert.equal((patched.match(/require\('node:sqlite'\)/g) || []).length, 1);
});
