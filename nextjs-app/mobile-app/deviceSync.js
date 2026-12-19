import { format } from 'date-fns';
import { setDeviceEndpoints } from '@/services/deviceEndpoints';
import { prepareDeviceSyncWorkspace, transactWorkspace, workspaceTables } from './workspace';
import {
  DEVICE_BINDING_KEY, forgetSupabaseSession, getDeviceSyncProvider, signInToSupabase,
  supabaseWorkspaceScope, validateSupabaseBinding,
} from './deviceSyncProviders';

const syncRequestEvent = 'pathwise:device-sync-now';
const batchLimit = 250;
const writeOrder = ['projects', 'phases', 'tasks', 'subtasks', 'habits', 'events', 'inspirations', 'preferences'];

function operationOrder({ table, value }) {
  const position = writeOrder.indexOf(table);
  return value === null ? 2 * writeOrder.length - position : position;
}

let connectingSupabase = false;
const tableLabels = {
  projects: '项目',
  phases: '阶段',
  tasks: '任务',
  subtasks: '子任务',
  events: '日程',
  habits: '习惯',
  inspirations: '灵感',
  preferences: '每日偏好',
};

function origin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('请输入有效的服务地址，例如 https://example.com');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('服务地址须为 HTTPS 站点地址，不含路径、查询参数或凭据');
  }
  return url.origin;
}

export function validateBinding(value) {
  if (value?.provider === 'supabase') return validateSupabaseBinding(value);
  const passcode = typeof value?.passcode === 'string' ? value.passcode.trim() : '';
  if (!passcode || passcode.length > 512) {
    throw new Error('请输入有效的工作区访问口令');
  }
  return {
    device: true,
    apiUrl: origin(value.apiUrl),
    passcode,
  };
}

export function getBinding() {
  try {
    return validateBinding(JSON.parse(localStorage.getItem(DEVICE_BINDING_KEY)));
  } catch {
    return { device: true };
  }
}

export function saveBinding(value) {
  const connection = validateBinding(value);
  const previous = getBinding();
  if (previous.apiUrl && previous.apiUrl !== connection.apiUrl) {
    throw new Error('此设备已关联工作区，不能直接切到另一个工作区');
  }
  localStorage.setItem(DEVICE_BINDING_KEY, JSON.stringify(connection));
  return connection;
}

export async function connectSupabaseBinding(credentials) {
  if (connectingSupabase) throw new Error('正在连接 Supabase，请稍候。');
  if (getDeviceSyncProvider(getBinding())) throw new Error('请先解除当前同步绑定。');
  connectingSupabase = true;
  let connection;
  try {
    connection = await signInToSupabase(credentials);
    await prepareDeviceSyncWorkspace(supabaseWorkspaceScope(connection));
    return saveBinding(connection);
  } catch (error) {
    if (connection) forgetSupabaseSession(connection);
    throw error;
  } finally {
    connectingSupabase = false;
  }
}

export function clearBinding() {
  const previous = getBinding();
  localStorage.removeItem(DEVICE_BINDING_KEY);
  forgetSupabaseSession(previous);
  const connection = { device: true };
  setDeviceEndpoints(connection);
  return connection;
}

export function triggerDeviceSyncNow() {
  window.dispatchEvent(new Event(syncRequestEvent));
}

export function mergeSyncResponse(db, sent, response) {
  const accepted = new Set(response.accepted);
  const remote = new Map();
  for (const [table, rows] of Object.entries(response.records)) {
    for (const row of rows) remote.set(`${table}/${row.value.id}`, row);
  }
  for (const operation of sent) {
    const key = `${operation.table}/${operation.id}`;
    const pending = db.pending[key];
    if (!pending || !accepted.has(key)) continue;
    if (pending.mutation === operation.mutation) delete db.pending[key];
    else pending.version = remote.get(key)?.version ?? null;
  }
  const merge = (table, rows) => {
    const list = [...remote.entries()]
      .filter(([key]) => key.startsWith(`${table}/`) && !db.pending[key])
      .map(([, row]) => row.value);
    return list.concat(rows.filter((row) => db.pending[`${table}/${row.id}`]));
  };
  for (const table of workspaceTables) db[table] = merge(table, db[table]);
  db.preferences = merge('preferences', db.preferences ? [{ ...db.preferences, id: 1 }] : [])[0] ?? null;
  db.versions = Object.fromEntries([...remote.entries()].map(([key, row]) => [key, row.version]));
  const checked = new Set(sent.map(({ table, id }) => `${table}/${id}`));
  db.conflicts = [...new Set([
    ...(db.conflicts ?? []).filter((key) => !checked.has(key)),
    ...response.conflicts.filter((key) => db.pending[key]),
  ])];
  db.conflictRecords = Object.fromEntries(db.conflicts.map((key) => [key, remote.get(key)?.value ?? null]));
}

function hasSameRemoteVersions(versions, records) {
  let count = 0;
  for (const [table, rows] of Object.entries(records)) {
    for (const { value, version } of rows) {
      const key = `${table}/${value.id}`;
      if (!Object.hasOwn(versions, key) || versions[key] !== version) return false;
      count += 1;
    }
  }
  return count === Object.keys(versions).length;
}

const wallTime = (value) => /(?:Z|[+-]\d{2}:\d{2})$/.test(value ?? '')
  ? format(new Date(value), "yyyy-MM-dd'T'HH:mm:ss.SSS")
  : value;

function toSyncOperation(operation) {
  if (operation.table !== 'events' || !operation.value) return operation;
  const value = { ...operation.value };
  for (const field of ['start_time', 'end_time', 'actual_start_time', 'actual_end_time']) {
    value[field] = wallTime(value[field]);
  }
  return { ...operation, value };
}

function conflictTitle(record, id) {
  const text = [record?.name, record?.title, record?.content]
    .find((field) => typeof field === 'string' && field.trim());
  if (!text) return `记录 #${id}`;
  const summary = text.trim().replace(/\s+/g, ' ');
  return summary.length > 80 ? `${summary.slice(0, 80)}…` : summary;
}

export function getDeviceConflicts() {
  return transactWorkspace((db) => (db.conflicts ?? [])
    .filter((key) => db.pending[key])
    .map((key) => {
      const { table, id, value } = db.pending[key];
      return {
        key, table, tableLabel: tableLabels[table], id,
        title: conflictTitle(value ?? db.conflictRecords?.[key], id),
        isDeleted: value === null,
        value,
      };
    }));
}

export function resolveDeviceConflict(key, useDevice) {
  return transactWorkspace((db) => {
    const pending = db.pending[key];
    if (!pending || !db.conflicts?.includes(key)) return;
    if (useDevice) {
      pending.version = db.versions[key] ?? null;
      pending.mutation = db.revision + 1;
    } else {
      delete db.pending[key];
      // 旧版保存的冲突会在下一次成功同步时取得云端记录。
      if (Object.hasOwn(db.conflictRecords ?? {}, key)) {
        const cloud = db.conflictRecords[key];
        const { table, id } = pending;
        if (table === 'preferences') {
          db.preferences = cloud;
        } else {
          db[table] = db[table].filter((row) => row.id !== id);
          if (cloud) db[table].push(cloud);
        }
      }
    }
    db.conflicts = db.conflicts.filter((item) => item !== key);
    if (db.conflictRecords) delete db.conflictRecords[key];
  }, { write: true, trackChanges: false }).then(() => {
    window.dispatchEvent(new Event('pathwise:workspace-saved'));
    window.dispatchEvent(new Event('pathwise:workspace-synced'));
  });
}

export function startDeviceSync(connection, onStatus) {
  const provider = getDeviceSyncProvider(connection);
  if (!provider) return () => {};
  const transport = provider(connection);
  let current;
  let queued = false;
  let stopped = false;
  let hasSynced = false;
  const controller = new AbortController();

  const sync = () => {
    if (stopped) return;
    if (current) {
      queued = true;
      return;
    }
    let localStatus = '已保存在本机';
    current = (async () => {
      const { sent, hasConflicts } = await transactWorkspace((db) => {
        const conflicts = new Set(db.conflicts);
        return {
          // Order the entire outbox before slicing. A linked event must never go
          // in an earlier batch than its parent, even when restoring a backup.
          sent: Object.entries(db.pending)
            .filter(([key]) => !conflicts.has(key))
            .map(([, operation]) => operation)
            .sort((a, b) => operationOrder(a) - operationOrder(b))
            .slice(0, batchLimit),
          hasConflicts: conflicts.size > 0,
        };
      });
      controller.signal.throwIfAborted();
      if (hasConflicts) localStatus = '有修改待确认';
      if (navigator.onLine === false) {
        onStatus(localStatus);
        return;
      }
      if (!hasSynced || sent.length || hasConflicts) onStatus(hasConflicts ? localStatus : '正在同步…');
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
      const result = await transport.exchange(sent.map(toSyncOperation), signal);
      const { changed, status, more } = await transactWorkspace((db) => {
        controller.signal.throwIfAborted();
        const changed = !hasSynced || sent.length > 0 || result.conflicts.length > 0 ||
          !hasSameRemoteVersions(db.versions, result.records);
        if (changed) mergeSyncResponse(db, sent, result);
        const status = db.conflicts.length ? '有修改待确认' : Object.keys(db.pending).length ? '有记录待同步' : '跨端已同步';
        const more = sent.length === batchLimit && (result.accepted.length || result.conflicts.length) &&
          Object.keys(db.pending).some((key) => !db.conflicts.includes(key));
        return { changed, status, more };
      }, { write: true, trackChanges: false, shouldCommit: (result) => result.changed });
      if (!stopped) {
        hasSynced = true;
        if (more) queued = true;
        onStatus(status);
        if (changed) window.dispatchEvent(new Event('pathwise:workspace-synced'));
      }
    })().catch((error) => {
      if (!stopped) onStatus(connection.provider === 'supabase' && navigator.onLine !== false
        ? error.message || 'Supabase 暂时无法同步，记录已保存在本机。'
        : localStatus);
    }).finally(() => {
      current = null;
      if (queued && !stopped) {
        queued = false;
        sync();
      }
    });
  };

  const visibleSync = () => { if (document.visibilityState === 'visible') sync(); };
  window.addEventListener('online', sync);
  window.addEventListener('offline', sync);
  window.addEventListener('focus', sync);
  window.addEventListener('pathwise:workspace-saved', sync);
  window.addEventListener(syncRequestEvent, sync);
  document.addEventListener('visibilitychange', visibleSync);
  const timer = setInterval(visibleSync, 30000);
  sync();
  return () => {
    stopped = true;
    controller.abort();
    transport.close?.();
    clearInterval(timer);
    window.removeEventListener('online', sync);
    window.removeEventListener('offline', sync);
    window.removeEventListener('focus', sync);
    window.removeEventListener('pathwise:workspace-saved', sync);
    window.removeEventListener(syncRequestEvent, sync);
    document.removeEventListener('visibilitychange', visibleSync);
  };
}
