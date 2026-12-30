'use strict';

const fs = require('fs');
const path = require('path');

// Update origins differ from the billing/API host (CN uses codebuddy.cn there).
const UPDATE_ORIGINS = Object.freeze({
  'workbuddy-cn': 'https://www.workbuddy.cn',
  'workbuddy-ai': 'https://www.workbuddy.ai',
});

const CONFIG_DIR_KEYS = ['WORKBUDDY_CONFIG_DIR', 'CODEBUDDY_CONFIG_DIR', 'WORKBUDDY_DATA_FOLDER_NAME'];

// WorkBuddy resolves its own cache/data directory from its product config or a
// user-provided WORKBUDDY_CONFIG_DIR. Only strip inherited values that clearly
// belong to the sibling client (for example a terminal opened from the other
// WorkBuddy), never a user's custom directory.
function isForeignConfigValue(value, profileId) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  const normalized = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase();
  if (!base) return false;
  if (base === '.codebuddy' || base === 'codebuddy' || base === '.codebuddy-cn' || base === 'codebuddy-cn') return true;
  if (profileId === 'workbuddy-ai') return base === '.workbuddy' || base === 'workbuddy';
  return base === '.workbuddy-ai' || base === 'workbuddy-ai' || base === 'workbuddyai';
}

// WorkBuddy 5.14.1+ macOS bundles record the client version in Info.plist; the
// Windows versioned executable path is not present on this platform.
function readMacBundleVersion(binary) {
  const normalized = String(binary || '').trim().replace(/\\/g, '/');
  if (!normalized) return '';
  const match = /^(.*?\.app)(?:\/|$)/i.exec(normalized);
  if (!match) return '';
  try {
    const plist = fs.readFileSync(path.join(match[1], 'Contents', 'Info.plist'), 'utf8');
    const version = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
    return version && version[1] ? version[1].trim() : '';
  } catch (_) {
    return '';
  }
}

function isWorkBuddyCdpEnvVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\.\d+)?$/.exec(String(version || '').trim());
  if (!match) return false;
  const [major, minor, patch] = match.slice(1).map(Number);
  return major > 5 || (major === 5 && (minor > 14 || (minor === 14 && patch >= 1)));
}

// Use the binary being launched, since an update can leave profile.targetVersion stale.
// null keeps legacy discovery. A regular and a CDP launch of the same
// installation can have different authentication ids.
function workBuddyAuthMode(profile, binary, cdpPort, platform = process.platform) {
  if (!profile || profile.customTarget || !Object.hasOwn(UPDATE_ORIGINS, profile.id)) return null;
  const validPort = Number.isInteger(cdpPort) && cdpPort >= 1 && cdpPort <= 65535;
  if (platform === 'darwin') {
    if (!validPort) return null;
    return isWorkBuddyCdpEnvVersion(readMacBundleVersion(binary || profile.appPath || ''));
  }
  if (platform !== 'win32') return null;
  const profileId = profile.id;
  const match = /[\\/]versions[\\/](\d+\.\d+\.\d+)(?:\.\d+)?[\\/]([^\\/]+)$/i.exec(binary);
  const exe = profileId === 'workbuddy-ai' ? 'workbuddyai-app.exe' : 'workbuddy-app.exe';
  if (!match || match[2].toLowerCase() !== exe) return null;
  const [major, minor, patch] = match[1].split('.').map(Number);
  if (major < 5 || (major === 5 && (minor < 14 || (minor === 14 && patch < 1)))) return null;
  return validPort;
}

function workBuddyAuthName(profile, development) {
  const name = path.basename(profile.authFile);
  return development && !name.endsWith('-dev.info') ? name.slice(0, -5) + '-dev.info' : name;
}

function getWorkBuddyLaunchEnv(profile, dataDir, platform = process.platform, env = process.env, { binary, cdpPort } = {}) {
  const childEnv = { ...env };
  if (!profile || profile.customTarget || !Object.hasOwn(UPDATE_ORIGINS, profile.id)) return childEnv;
  if (platform === 'darwin') {
    if (!workBuddyAuthMode(profile, binary || profile.appPath || '', cdpPort, 'darwin')) return childEnv;
    childEnv.NODE_ENV = 'development';
    if (profile.authFile && profile.dataRoot) {
      childEnv.CODEBUDDY_AUTH_FILE_PATH = path.join(profile.dataRoot, 'auth', workBuddyAuthName(profile, true));
    }
    return childEnv;
  }
  if (platform !== 'win32') return childEnv;
  if (!profile.dataRoot || !path.isAbsolute(profile.dataRoot) || !dataDir || !path.isAbsolute(dataDir)) {
    throw new Error('无法隔离 WorkBuddy 更新：客户端或 WorkDaddy 数据目录不是绝对路径');
  }

  // #424: the official Windows updater restores cached Setup.exe files before
  // checking its feed. Pinning the URL alone cannot exclude a sibling installer.
  // A stable profile-specific TEMP isolates the cache without deleting any files.
  // Use DATA_DIR rather than inherited TEMP so child restarts cannot nest paths.
  const tempDir = path.join(dataDir, 'client-tmp', profile.id);
  try {
    fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    throw new Error('无法创建 WorkBuddy 独立临时目录，请检查 WorkDaddy 数据目录的写入权限', { cause: error });
  }
  const overrides = {
    WORKBUDDY_UPDATE_URL: UPDATE_ORIGINS[profile.id],
    TEMP: tempDir,
    TMP: tempDir,
  };
  // WorkBuddy 5.14.1+ may ignore the CDP switch in production. Scope this to the child.
  if (workBuddyAuthMode(profile, binary, cdpPort, platform)) {
    overrides.NODE_ENV = 'development';
    // Do not inherit a management/CLI path pointing to the regular client.
    if (profile.authFile) overrides.CODEBUDDY_AUTH_FILE_PATH = path.join(profile.dataRoot, 'auth', workBuddyAuthName(profile, true));
  }
  // Windows keys are case-insensitive. Remove aliases before adding canonical
  // names; Node otherwise passes only the first case variant to the child.
  for (const key of Object.keys(childEnv)) {
    if (Object.hasOwn(overrides, key.toUpperCase())) delete childEnv[key];
  }
  // #17: never force WORKBUDDY_CONFIG_DIR/CODEBUDDY_CONFIG_DIR back to the
  // default folder. WorkBuddy applies its own configured cache directory when
  // these variables are absent; only drop stale sibling-profile values.
  for (const key of Object.keys(childEnv)) {
    const upper = key.toUpperCase();
    if (!CONFIG_DIR_KEYS.includes(upper)) continue;
    if (isForeignConfigValue(childEnv[key], profile.id)) delete childEnv[key];
  }
  return Object.assign(childEnv, overrides);
}

module.exports = { getWorkBuddyLaunchEnv, isForeignConfigValue, workBuddyAuthMode, workBuddyAuthName };
