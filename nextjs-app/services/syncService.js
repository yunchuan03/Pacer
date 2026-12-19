import { API_BASE_URL, buildBackendHeaders, getDeviceWorkspaceTransport } from './http';
import { getCurrentUserId } from './userSession';

/**
 * 双端云端同步客户端服务。
 *
 * 设计要点：
 * - 将本地 `aitask:ai:*` 键规范化为后端跨用户隔离的语义 `state_key`（如 `conversation:idea-triage`）；
 * - 所有云端读写均静默容错（网络断开 / 服务未启 / 单测 mock 未拦截时绝不抛错阻塞本地体验）；
 * - 提供按 key 维度的防抖写入，避免用户输入草稿时触发高频 HTTP 请求。
 */

const LOCAL_PREFIX = 'aitask:ai:';
const USER_SCOPE_SUFFIX_REGEX = /:u\d+$/;
const pendingDebounceTimers = new Map();
const inFlightWrites = new Map();
const writeListeners = new Set();
let inFlightSummaryEntry = null;
const inFlightStateEntries = new Map();

const outboxKey = () => `aitask:sync:outbox:${API_BASE_URL}:u${getCurrentUserId()}`;
const outboxes = new Map();
const unpersistedWrites = new WeakSet();

function readOutbox(scope = outboxKey()) {
  const entries = outboxes.get(scope) || new Map();
  const prefix = `${scope}:`;
  try {
    const storage = window.localStorage;
    const stored = new Set();
    for (let index = 0; index < storage.length; index += 1) {
      const storageKey = storage.key(index);
      if (!storageKey?.startsWith(prefix)) continue;
      const key = storageKey.slice(prefix.length);
      const entry = JSON.parse(storage.getItem(storageKey));
      if (!entry || !Number.isFinite(entry.client_updated_at)) continue;
      stored.add(key);
      if (JSON.stringify(entry) !== JSON.stringify(entries.get(key))) {
        entries.set(key, entry);
      }
    }
    for (const key of entries.keys()) {
      if (!stored.has(key) && !unpersistedWrites.has(entries.get(key))) entries.delete(key);
    }
  } catch {
    // Keep the in-memory outbox when storage is unavailable.
  }
  outboxes.set(scope, entries);
  return entries;
}

function persistCloudWrite(scope, key, entry) {
  const storageKey = `${scope}:${key}`;
  try {
    if (entry) {
      window.localStorage.setItem(storageKey, JSON.stringify(entry));
    } else {
      window.localStorage.removeItem(storageKey);
    }
  } catch {
    // Local storage can be unavailable. Keep pending writes in memory for this tab.
    if (entry) unpersistedWrites.add(entry);
  }
  writeListeners.forEach((listener) => listener());
}

export const getPendingCloudWriteCount = () => readOutbox().size;
export const subscribePendingCloudWrites = (listener) => {
  const onStorage = (event) => {
    if (event.key === null || event.key.startsWith(`${outboxKey()}:`)) listener();
  };
  writeListeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    writeListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
};

function queueCloudWrite(scope, key, payload, clientUpdatedAt) {
  const entries = readOutbox(scope);
  if ((entries.get(key)?.client_updated_at ?? -1) > clientUpdatedAt) return;
  const entry = { payload, client_updated_at: clientUpdatedAt };
  entries.set(key, entry);
  persistCloudWrite(scope, key, entry);
}

function sendCloudWrite(scope, key) {
  const entry = readOutbox(scope).get(key);
  if (!entry || scope !== outboxKey()) return Promise.resolve(null);
  if (inFlightWrites.has(entry)) return inFlightWrites.get(entry);
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const request = silentJsonFetch(`/sync/states/${encodedKey}`, {
    method: 'PUT',
    body: JSON.stringify(entry),
  }).then((data) => {
    const pending = readOutbox(scope);
    if (data?.state_key === key && pending.get(key) === entry) {
      pending.delete(key);
      persistCloudWrite(scope, key, null);
    }
    return data;
  }).finally(() => inFlightWrites.delete(entry));
  inFlightWrites.set(entry, request);
  return request;
}

function retryPendingCloudWrites() {
  const scope = outboxKey();
  for (const key of readOutbox(scope).keys()) {
    if (!pendingDebounceTimers.has(key)) void sendCloudWrite(scope, key);
  }
}

function cancelCloudWrite(key) {
  clearTimeout(pendingDebounceTimers.get(key));
  pendingDebounceTimers.delete(key);
  const scope = outboxKey();
  if (readOutbox(scope).delete(key)) persistCloudWrite(scope, key, null);
}

/**
 * 将本地 storageKey（如 `aitask:ai:conversation:idea-triage:u1`）映射为云端同步键（`conversation:idea-triage`）。
 * 非本应用约定的键返回 null（不做云端同步）。
 */
export function toCloudSyncKey(storageKey) {
  if (typeof storageKey !== 'string') {
    return null;
  }
  const trimmed = storageKey.trim();
  if (!trimmed.startsWith(LOCAL_PREFIX)) {
    return null;
  }
  const stripped = trimmed.slice(LOCAL_PREFIX.length).replace(USER_SCOPE_SUFFIX_REGEX, '').trim();
  return stripped || null;
}

async function silentJsonFetch(path, options = {}) {
  const device = getDeviceWorkspaceTransport();
  if (device) {
    // A device workspace keeps AI drafts and conversations in its local UI storage.
    return path === '/sync/summary' ? (await device(path)).data : null;
  }
  if (typeof globalThis.fetch !== 'function') {
    return null;
  }
  try {
    const response = await globalThis.fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: buildBackendHeaders(options.headers),
      cache: 'no-store',
    });
    if (!response || !response.ok) {
      return null;
    }
    if (typeof response.json !== 'function') {
      return null;
    }
    const data = await response.json().catch(() => null);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export async function fetchSyncSummary() {
  const currentFetch = globalThis.fetch;
  if (inFlightSummaryEntry && inFlightSummaryEntry.fetchFn === currentFetch) {
    return inFlightSummaryEntry.promise;
  }
  const entry = { fetchFn: currentFetch, promise: null };
  entry.promise = silentJsonFetch('/sync/summary', { method: 'GET' })
    .then((data) => {
      if (!data || typeof data.revision !== 'string') {
        return null;
      }
      retryPendingCloudWrites();
      return data;
    })
    .finally(() => {
      if (inFlightSummaryEntry === entry) {
        inFlightSummaryEntry = null;
      }
    });
  inFlightSummaryEntry = entry;
  return entry.promise;
}

export async function fetchCloudState(stateKey) {
  const key = toCloudSyncKey(stateKey) || (typeof stateKey === 'string' ? stateKey.trim() : '');
  if (!key) {
    return null;
  }
  const currentFetch = globalThis.fetch;
  const existing = inFlightStateEntries.get(key);
  if (existing && existing.fetchFn === currentFetch) {
    return existing.promise;
  }
  // An offline reset removes the local conversation. Until its PUT lands, the
  // outbox is the only record that an older server transcript was cleared.
  const pending = key.startsWith('conversation:') ? readOutbox().get(key) : null;
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const entry = { fetchFn: currentFetch, promise: null };
  entry.promise = silentJsonFetch(`/sync/states/${encodedKey}`, { method: 'GET' })
    .then((data) => {
      if (pending?.payload?.cleared === true &&
          pending.client_updated_at >= Number(data?.client_updated_at ?? data?.payload?.savedAt ?? 0)) {
        return { state_key: key, ...pending };
      }
      if (!data || typeof data.state_key !== 'string') {
        return null;
      }
      return data;
    })
    .finally(() => {
      if (inFlightStateEntries.get(key) === entry) {
        inFlightStateEntries.delete(key);
      }
    });
  inFlightStateEntries.set(key, entry);
  return entry.promise;
}

export async function saveCloudState(stateKey, payload, clientUpdatedAt = Date.now()) {
  if (getDeviceWorkspaceTransport()) return null;
  const key = toCloudSyncKey(stateKey) || (typeof stateKey === 'string' ? stateKey.trim() : '');
  if (!key) {
    return null;
  }
  const existingTimer = pendingDebounceTimers.get(key);
  if (existingTimer) {
    clearTimeout(existingTimer);
    pendingDebounceTimers.delete(key);
  }
  const scope = outboxKey();
  queueCloudWrite(scope, key, payload, Number.isFinite(Number(clientUpdatedAt))
    ? Math.trunc(Number(clientUpdatedAt))
    : Date.now());
  return sendCloudWrite(scope, key);
}

export async function deleteCloudState(stateKey) {
  const key = toCloudSyncKey(stateKey) || (typeof stateKey === 'string' ? stateKey.trim() : '');
  if (!key) {
    return null;
  }
  cancelCloudWrite(key);
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  return silentJsonFetch(`/sync/states/${encodedKey}`, { method: 'DELETE' });
}

export async function batchDeleteCloudStates(storageOrCloudKeys = []) {
  const keys = Array.from(
    new Set(
      (Array.isArray(storageOrCloudKeys) ? storageOrCloudKeys : [])
        .map((raw) => toCloudSyncKey(raw) || (typeof raw === 'string' ? raw.trim() : ''))
        .filter(Boolean)
    )
  );
  if (keys.length === 0) {
    return null;
  }
  for (const key of keys) {
    cancelCloudWrite(key);
  }
  return silentJsonFetch('/sync/states/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ keys }),
  });
}

/**
 * 防抖写入云端状态（用于文本草稿/表单编辑，合并高频变更）。
 */
export function scheduleCloudStateSave(
  stateKey,
  payload,
  { delayMs = 600, clientUpdatedAt = Date.now() } = {}
) {
  if (getDeviceWorkspaceTransport()) return;
  const key = toCloudSyncKey(stateKey) || (typeof stateKey === 'string' ? stateKey.trim() : '');
  if (!key) {
    return;
  }
  const scope = outboxKey();
  queueCloudWrite(scope, key, payload, clientUpdatedAt);
  const existingTimer = pendingDebounceTimers.get(key);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  const timer = setTimeout(() => {
    pendingDebounceTimers.delete(key);
    void sendCloudWrite(scope, key);
  }, delayMs);
  pendingDebounceTimers.set(key, timer);
}

export function cancelPendingCloudSaves() {
  for (const timer of pendingDebounceTimers.values()) {
    clearTimeout(timer);
  }
  pendingDebounceTimers.clear();
  outboxes.clear();
  inFlightWrites.clear();
  inFlightSummaryEntry = null;
  inFlightStateEntries.clear();
}
