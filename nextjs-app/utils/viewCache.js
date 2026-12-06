/**
 * 轻量内存级视图缓存（Stale-While-Revalidate）。
 *
 * 目标：
 * 1. 页面之间来回切换（工作台 / 创建计划 / 日程 / 设置 / 项目详情）时，
 *    先 0ms 渲染上次已加载的数据，再在后台静默刷新，消除整页白屏与 LoadingSpinner 闪烁。
 * 2. 测试环境默认跳过隐式缓存，避免不同单元测试用例之间相互串数据（可通过 force 显式测试）。
 */

const cacheStore = new Map();
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;
const MAX_CACHED_VIEWS = 32;

const isTestEnv = () =>
  typeof process !== 'undefined' && process.env && process.env.NODE_ENV === 'test';

export function getCachedView(key, { maxAgeMs = DEFAULT_MAX_AGE_MS, force = false } = {}) {
  if (!key || (!force && isTestEnv())) {
    return undefined;
  }
  const entry = cacheStore.get(key);
  if (!entry) {
    return undefined;
  }
  if (maxAgeMs > 0 && Date.now() - entry.updatedAt > maxAgeMs) {
    cacheStore.delete(key);
    return undefined;
  }
  cacheStore.delete(key);
  cacheStore.set(key, entry);
  return entry.value;
}

export function setCachedView(key, value, { force = false } = {}) {
  if (!key || (!force && isTestEnv())) {
    return;
  }
  cacheStore.delete(key);
  cacheStore.set(key, {
    value,
    updatedAt: Date.now(),
  });
  if (cacheStore.size > MAX_CACHED_VIEWS) cacheStore.delete(cacheStore.keys().next().value);
}

export function invalidateCachedView(keyOrPrefix) {
  if (!keyOrPrefix) {
    return;
  }
  if (cacheStore.has(keyOrPrefix)) {
    cacheStore.delete(keyOrPrefix);
    return;
  }
  for (const key of cacheStore.keys()) {
    if (key.startsWith(keyOrPrefix)) {
      cacheStore.delete(key);
    }
  }
}

export function clearViewCache() {
  cacheStore.clear();
}
