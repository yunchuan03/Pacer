import { apiRequest } from './http';
import { getAppVersionInfo } from './nativeBridge';

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LAST_CHECK_KEY = 'aitask.appUpdate.lastCheck';
const DISMISSED_VERSIONS_KEY = 'aitask.appUpdate.dismissedVersions';
const VERSION_PATTERN = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9a-z-]+(?:\.[0-9a-z-]+)*))?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i;
let automaticCheck;

function parseVersion(value) {
  const match = typeof value === 'string' && VERSION_PATTERN.exec(value.trim());
  if (!match) return null;

  const [, major, minor = '0', patch = '0', prerelease] = match;
  return { core: [major, minor, patch], prerelease: prerelease?.split('.') || [] };
}

function compareNumbers(a, b) {
  const left = BigInt(a);
  const right = BigInt(b);
  return left === right ? 0 : left > right ? 1 : -1;
}

/** 按 SemVer 优先级比较，并兼容省略补丁号的旧版本。 */
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return Number(Boolean(left)) - Number(Boolean(right));

  for (let index = 0; index < left.core.length; index += 1) {
    const order = compareNumbers(left.core[index], right.core[index]);
    if (order) return order;
  }

  if (!left.prerelease.length || !right.prerelease.length) {
    return Number(!left.prerelease.length) - Number(!right.prerelease.length);
  }

  for (let index = 0; index < Math.min(left.prerelease.length, right.prerelease.length); index += 1) {
    const aPart = left.prerelease[index];
    const bPart = right.prerelease[index];
    if (aPart === bPart) continue;

    const aNumeric = /^\d+$/.test(aPart);
    const bNumeric = /^\d+$/.test(bPart);
    if (aNumeric && bNumeric) {
      const order = compareNumbers(aPart, bPart);
      if (order) return order;
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    } else {
      return aPart < bPart ? -1 : 1;
    }
  }

  return Math.sign(left.prerelease.length - right.prerelease.length);
}

function normalizeVersionCode(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const code = Number(value);
  return Number.isSafeInteger(code) && code > 0 ? code : null;
}

export function isUpdateAvailable(current, remote) {
  const currentCode = normalizeVersionCode(current?.versionCode);
  const latestCode = normalizeVersionCode(remote?.latest_version_code);
  const minimumCode = normalizeVersionCode(remote?.min_supported_version_code);
  const forceUpdate = currentCode !== null && minimumCode !== null && currentCode < minimumCode;
  const isNewer = currentCode !== null && latestCode !== null && currentCode !== latestCode
    ? latestCode > currentCode
    : Boolean(parseVersion(remote?.latest_version)) && compareVersions(remote.latest_version, current?.version) > 0;

  return { updateAvailable: forceUpdate || isNewer, forceUpdate };
}

function readStorage(key, fallback) {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // 存储不可用时仍允许检查更新。
  }
}

function getDismissedVersions() {
  const versions = readStorage(DISMISSED_VERSIONS_KEY, []);
  return Array.isArray(versions) ? versions : [];
}

export function dismissUpdateVersion(version) {
  writeStorage(DISMISSED_VERSIONS_KEY, [...new Set([...getDismissedVersions(), version])]);
}

function checkError(current, reason) {
  const messages = {
    offline: '当前处于离线状态，联网后可检查更新。',
    unconfigured: '尚未关联云端工作区，关联后可检查更新。',
    'release-unconfigured': '此工作区尚未配置应用更新服务。',
    network: '暂时无法检查更新，请稍后重试。',
  };
  return { status: 'error', current, reason, error: messages[reason] };
}

async function requestUpdate(force) {
  let current;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    current = await getAppVersionInfo();
    if (globalThis.navigator?.onLine === false) return checkError(current, 'offline');

    const { data: remote, error, versionCheckUnavailable } = await apiRequest('/app/version', {
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    if (versionCheckUnavailable) return checkError(current, versionCheckUnavailable);
    const hasVersion = Boolean(parseVersion(remote?.latest_version));
    if (error || (!hasVersion && normalizeVersionCode(remote?.latest_version_code) === null)) {
      return checkError(current, globalThis.navigator?.onLine === false ? 'offline' : 'network');
    }

    writeStorage(LAST_CHECK_KEY, Date.now());
    const { updateAvailable, forceUpdate } = isUpdateAvailable(current, remote);
    if (!updateAvailable) return { status: 'up-to-date', current };

    const version = hasVersion ? remote.latest_version : String(remote.latest_version_code);
    const status = !force && !forceUpdate && getDismissedVersions().includes(version) ? 'dismissed' : 'available';
    return { status, current, remote, version, forceUpdate };
  } catch {
    return checkError(current, globalThis.navigator?.onLine === false ? 'offline' : 'network');
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkForAppUpdate({ force = false } = {}) {
  if (force) return requestUpdate(true);
  if (automaticCheck) return automaticCheck;

  const lastCheck = readStorage(LAST_CHECK_KEY, null);
  const elapsed = Date.now() - lastCheck;
  if (typeof lastCheck === 'number' && elapsed >= 0 && elapsed < CHECK_INTERVAL_MS) {
    return { status: 'throttled' };
  }

  automaticCheck = requestUpdate(false).finally(() => { automaticCheck = undefined; });
  return automaticCheck;
}
