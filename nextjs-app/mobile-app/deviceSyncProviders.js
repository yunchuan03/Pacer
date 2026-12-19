import { workspaceTables } from './workspace';

export const DEVICE_BINDING_KEY = 'pathwise-device-binding-v1';
const SESSION_PREFIX = 'pacer-supabase-session-';
// Reuse the probed Auth client on the first sync. Starting a second client
// with the same storage key can race a session refresh.
const signedInClients = new Map();
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const supabaseWorkspaceScope = ({ projectUrl, workspaceId }) => JSON.stringify(['supabase', projectUrl, workspaceId]);

function isPublishableKey(key) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  try {
    const [header, payload, signature, extra] = key.split('.');
    return Boolean(header && payload && signature && !extra &&
      JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))).role === 'anon');
  } catch {
    return false;
  }
}

function supabaseSettings(input) {
  let url;
  try {
    url = new URL(input.projectUrl.trim());
  } catch {
    throw new Error('请输入 Supabase 项目的 HTTPS 地址。');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Supabase 项目地址只需填写 HTTPS 站点地址，例如 https://你的项目.supabase.co。');
  }
  const publishableKey = typeof input.publishableKey === 'string' ? input.publishableKey.trim() : '';
  if (!isPublishableKey(publishableKey)) {
    throw new Error('请填写项目的 Publishable Key 或旧版 anon key。');
  }
  return { projectUrl: url.origin, publishableKey };
}

export function validateSupabaseBinding(value) {
  if (!uuidPattern.test(value.workspaceId) || !uuidPattern.test(value.sessionId) ||
      typeof value.email !== 'string' || !value.email) {
    throw new Error('Supabase 绑定信息不完整。');
  }
  return {
    device: true,
    provider: 'supabase',
    ...supabaseSettings(value),
    workspaceId: value.workspaceId,
    sessionId: value.sessionId,
    email: value.email,
  };
}

async function bindingClient(connection, login) {
  const { createClient } = await import('@supabase/supabase-js');
  const storageKey = SESSION_PREFIX + connection.sessionId;
  const storage = {
    getItem: (key) => localStorage.getItem(key),
    setItem(key, value) {
      const saved = JSON.parse(localStorage.getItem(DEVICE_BINDING_KEY));
      if (login?.inProgress || saved?.sessionId === connection.sessionId) localStorage.setItem(key, value);
    },
    removeItem: (key) => localStorage.removeItem(key),
  };
  return createClient(connection.projectUrl, connection.publishableKey, {
    auth: { storageKey, storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch(input, init) {
        const timeout = AbortSignal.timeout(15000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, redirect: 'error', cache: 'no-store', signal });
      },
    },
  });
}

function syncError(error) {
  if (['PGRST106', 'PGRST202', '42883'].includes(error.code)) return new Error('此 Supabase 项目尚未安装步调同步接口。');
  if (error.code === '42501') return new Error('此账号未关联步调工作区，请在 Supabase 中配置账号映射。');
  if (['PGRST301', 'PGRST303'].includes(error.code)) return new Error('Supabase 登录已失效，请解除绑定后重新登录。');
  return new Error('Supabase 暂时无法同步，记录已保存在本机。');
}

// Merging a snapshot replaces every unqueued row. Never interpret a missing
// table, an unacknowledged write or a truncated response as a remote deletion.
function validateSnapshot(data, changes) {
  const invalid = () => new Error('同步响应不完整，记录已保存在本机。');
  if (!Array.isArray(data?.accepted) || !Array.isArray(data?.conflicts)) throw invalid();
  const records = new Map();
  for (const table of [...workspaceTables, 'preferences']) {
    const rows = data.records?.[table];
    if (!Array.isArray(rows)) throw invalid();
    for (const row of rows) {
      const id = row?.value?.id;
      const key = `${table}/${id}`;
      if (!Number.isInteger(id) || id < 1 || id > 2147483647 || (table === 'preferences' && id !== 1) ||
          records.has(key) || !/^[0-9a-f]{64}$/.test(row.version)) throw invalid();
      records.set(key, row.value);
    }
  }
  const accepted = new Set(data.accepted);
  const outcomes = new Set([...data.accepted, ...data.conflicts]);
  if (outcomes.size !== changes.length || outcomes.size !== data.accepted.length + data.conflicts.length) throw invalid();
  for (const { table, id, value } of changes) {
    const key = `${table}/${id}`;
    if (!outcomes.has(key)) throw invalid();
    if (!accepted.has(key)) continue;
    if (records.has(key) !== (value !== null)) throw invalid();
    if (['tasks', 'subtasks'].includes(table) && value && ['remaining_minutes', 'defer_until'].some(
      (field) => value[field] != null && records.get(key)[field] == null
    )) throw new Error('云端尚未支持剩余工作量，请更新同步接口。本机记录已保留。');
    if (table === 'events' && value?.work_log && !records.get(key).work_log) {
      throw new Error('云端缺少历史工时记录，请更新步调同步接口。本机记录已保留。');
    }
  }
  return data;
}

async function exchangeSupabase(client, changes, workspaceId, signal) {
  const call = client.schema('pacer_sync').rpc('sync_device_workspace', {
    p_changes: changes,
    p_workspace_id: workspaceId,
  });
  const { data, error } = await (signal ? call.abortSignal(signal) : call);
  if (error) throw syncError(error);
  if (workspaceId && data?.workspace_id !== workspaceId) {
    throw new Error('Supabase 同步响应无效，记录已保存在本机。');
  }
  return workspaceId ? validateSnapshot(data, changes) : data;
}

export function forgetSupabaseSession(connection) {
  if (connection.provider !== 'supabase') return;
  const client = signedInClients.get(connection.sessionId);
  signedInClients.delete(connection.sessionId);
  if (client) void client.auth.dispose();
  localStorage.removeItem(SESSION_PREFIX + connection.sessionId);
}

export async function signInToSupabase(input) {
  const credentials = supabaseSettings(input);
  const connection = { ...credentials, provider: 'supabase', sessionId: crypto.randomUUID() };
  const login = { inProgress: true };
  const client = await bindingClient(connection, login);
  try {
    const { data, error } = await client.auth.signInWithPassword({ email: input.email.trim(), password: input.password });
    if (error || !data?.session || !data.user?.email) throw new Error('登录 Supabase 失败，请检查项目地址、公开密钥、邮箱和密码。');
    const result = await exchangeSupabase(client, [], null);
    const binding = validateSupabaseBinding({ ...connection, workspaceId: result?.workspace_id, email: data.user.email });
    signedInClients.set(binding.sessionId, client);
    return binding;
  } catch (error) {
    await client.auth.dispose();
    forgetSupabaseSession(connection);
    throw error;
  } finally {
    login.inProgress = false;
  }
}

const providers = {
  supabase(connection) {
    const ready = Promise.resolve(signedInClients.get(connection.sessionId) ?? bindingClient(connection));
    signedInClients.delete(connection.sessionId);
    return {
      async exchange(changes, signal) {
        const client = await ready;
        signal.throwIfAborted();
        const { data, error } = await client.auth.getSession();
        signal.throwIfAborted();
        if (error?.name === 'AuthRetryableFetchError') throw syncError(error);
        if (!data?.session) throw new Error('Supabase 登录已失效，请解除绑定后重新登录。');
        return exchangeSupabase(client, changes, connection.workspaceId, signal);
      },
      close: () => ready.then((client) => client.auth.dispose(), () => {}),
    };
  },
  legacy(connection) {
    return {
      async exchange(changes, signal) {
        const response = await fetch(`${connection.apiUrl}/sync/device-workspace`, {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', 'X-Access-Passcode': connection.passcode },
          body: JSON.stringify({ changes }),
          signal,
        });
        if (!response.ok) throw new Error('无法连接同步服务');
        return validateSnapshot(await response.json(), changes);
      },
    };
  },
};

export function getDeviceSyncProvider(connection) {
  const provider = connection.provider ?? (connection.apiUrl ? 'legacy' : null);
  return Object.hasOwn(providers, provider) ? providers[provider] : null;
}
