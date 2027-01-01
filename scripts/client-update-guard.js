'use strict';

// 禁用 WorkBuddy / WorkBuddy AI / WorkBuddy Code（CodeBuddy）客户端自动更新。
//
// 三个客户端都把更新检查地址缓存在 <dataRoot>/cache/update-endpoint.json
// （形如 {"endpoint":"https://www.workbuddy.cn"}），custom updater 启动与定时
// 检查都读这里。禁用方式：把 endpoint 改写为不可达地址并持续守卫——客户端在
// 配置刷新时会把真实值写回，daemon 只要在存续期间发现内容被改回就立刻再次
// 改写，更新检查就会一直失败（客户端按“无更新”处理，不影响登录与对话）。
// 只动 userData 缓存文件：不修改客户端安装目录、app.asar 或系统配置；关闭
// 开关时恢复备份的原端点。持久化状态放在 WorkDaddy 共享数据目录。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { replaceFileWithRetry } = require('./atomic-file-write.js');

const GUARD_STATE_FILE = 'client-update-guard.json';
const HOOK_ENDPOINT = 'http://127.0.0.1:9';
const WATCH_POLL_MS = 5000;

const CLIENT_TARGETS = [
  { key: 'workbuddy', name: 'WorkBuddy（国内版）', dataRoot: path.join(os.homedir(), '.workbuddy'), defaultEndpoint: 'https://www.workbuddy.cn' },
  { key: 'workbuddy-ai', name: 'WorkBuddy AI', dataRoot: path.join(os.homedir(), '.workbuddy-ai'), defaultEndpoint: 'https://www.workbuddy.ai' },
  { key: 'codebuddy', name: 'WorkBuddy Code（CodeBuddy）', dataRoot: path.join(os.homedir(), '.codebuddy'), defaultEndpoint: 'https://www.workbuddy.cn' },
];

// 四个 WorkDaddy 发行版各自只暴露自己对应客户端的更新开关。
const PROFILE_TARGET_KEYS = {
  'workbuddy-cn': 'workbuddy',
  'workbuddy-ai': 'workbuddy-ai',
  'codebuddy-cn': 'codebuddy',
  'codebuddy-intl': 'codebuddy',
};

function targetKeyForProfile(profileId) {
  const key = String(profileId || '').trim().toLowerCase();
  return PROFILE_TARGET_KEYS[key] || '';
}

function endpointFileFor(target) {
  return path.join(target.dataRoot, 'cache', 'update-endpoint.json');
}

function readEndpoint(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed.endpoint === 'string' && /^https?:\/\//.test(parsed.endpoint) ? parsed.endpoint : '';
  } catch (_) { return ''; }
}

function writeEndpoint(file, endpoint) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  replaceFileWithRetry(file, JSON.stringify({ endpoint }) + '\n', 0o644);
}

function readState(stateDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(stateDir, GUARD_STATE_FILE), 'utf8'));
    return parsed && typeof parsed.targets === 'object' && parsed.targets ? parsed.targets : {};
  } catch (_) { return {}; }
}

function writeState(stateDir, targets) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  replaceFileWithRetry(path.join(stateDir, GUARD_STATE_FILE),
    JSON.stringify({ targets }, null, 2) + '\n', 0o600);
}

// 单例守卫器：daemon 存续期间对所有已启用目标做轮询守卫。客户端原子替换
// update-endpoint.json 时 fs.watch 可能失效，所以用固定间隔轮询内容。
function createClientUpdateGuard({ stateDir, targets: targetOverrides, profileId, log = () => {}, now = () => Date.now() }) {
  const available = Array.isArray(targetOverrides) && targetOverrides.length ? targetOverrides : CLIENT_TARGETS;
  const hasProfile = profileId !== undefined && profileId !== null && String(profileId).trim() !== '';
  const profileTargetKey = hasProfile ? targetKeyForProfile(profileId) : '';
  const targets = hasProfile ? available.filter((target) => target.key === profileTargetKey) : available;
  const timers = new Set();
  let running = false;
  let stopped = false;

  function targetByKey(key) {
    return targets.find((target) => target.key === key) || null;
  }

  function hookActive(target) {
    return readEndpoint(endpointFileFor(target)) === HOOK_ENDPOINT;
  }

  function guardOnce(target) {
    const file = endpointFileFor(target);
    if (hookActive(target)) return true;
    try {
      writeEndpoint(file, HOOK_ENDPOINT);
      log(`[client-update-guard] 已拦截 ${target.name} 更新检查 (${file})`);
      return true;
    } catch (error) {
      log(`[client-update-guard] 拦截 ${target.name} 失败: ${error.message}`);
      return false;
    }
  }

  function schedule(target) {
    if (stopped) return;
    const timer = setInterval(() => {
      try { guardOnce(target); } catch (_) {}
    }, WATCH_POLL_MS);
    timer.unref && timer.unref();
    timers.add(timer);
  }

  function resume() {
    if (stopped) return { resumed: [] };
    const state = readState(stateDir);
    const resumed = [];
    for (const target of targets) {
      const entry = state[target.key];
      if (!entry || entry.enabled !== true) {
        // 状态里没有启用记录但端点仍指向不可达地址（状态文件被并发覆盖或旧版本遗留）：
        // 自动恢复默认更新端点，避免开关显示关闭却一直拦截更新。
        if (target.defaultEndpoint && readEndpoint(endpointFileFor(target)) === HOOK_ENDPOINT) {
          try { writeEndpoint(endpointFileFor(target), target.defaultEndpoint); } catch (_) {}
        }
        continue;
      }
      if (guardOnce(target)) resumed.push(target.key);
      schedule(target);
    }
    running = resumed.length > 0;
    return { resumed };
  }

  function setEnabled(key, enabled) {
    const target = targetByKey(key);
    if (!target) throw new Error('未知的客户端更新目标');
    const state = readState(stateDir);
    const file = endpointFileFor(target);
    if (enabled) {
      const current = readEndpoint(file);
      if (!current) throw new Error(`未找到 ${target.name} 的更新端点缓存（客户端尚未运行过）`);
      const prior = state[key] && state[key].enabled === true ? state[key].originalEndpoint : current;
      state[key] = { enabled: true, originalEndpoint: prior, hookedAt: now() };
      writeState(stateDir, state);
      guardOnce(target);
      schedule(target);
      running = true;
      return listTargets(state);
    }
    const entry = state[key];
    if (entry && entry.enabled === true && entry.originalEndpoint) {
      try { writeEndpoint(file, entry.originalEndpoint); } catch (_) {}
      log(`[client-update-guard] 已恢复 ${target.name} 原更新端点`);
    } else if (readEndpoint(file) === HOOK_ENDPOINT && target.defaultEndpoint) {
      try { writeEndpoint(file, target.defaultEndpoint); } catch (_) {}
      log(`[client-update-guard] 已恢复 ${target.name} 默认更新端点`);
    }
    delete state[key];
    writeState(stateDir, state);
    return listTargets(state);
  }

  function listTargets(state = readState(stateDir)) {
    return targets.map((target) => {
      const file = endpointFileFor(target);
      const entry = state[target.key] || null;
      return {
        key: target.key,
        name: target.name,
        installed: fs.existsSync(file),
        enabled: !!(entry && entry.enabled === true),
        currentEndpoint: readEndpoint(file),
        originalEndpoint: entry ? entry.originalEndpoint || '' : '',
      };
    });
  }

  function stop() {
    stopped = true;
    for (const timer of timers) { try { clearInterval(timer); } catch (_) {} }
    timers.clear();
    running = false;
  }

  return { resume, setEnabled, listTargets, stop, get running() { return running; }, HOOK_ENDPOINT };
}

module.exports = { createClientUpdateGuard, CLIENT_TARGETS, PROFILE_TARGET_KEYS, targetKeyForProfile, HOOK_ENDPOINT, endpointFileFor, readEndpoint, readState, writeState, GUARD_STATE_FILE };
