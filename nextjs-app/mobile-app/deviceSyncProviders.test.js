import { afterEach, expect, it, vi } from 'vitest';
import { DEVICE_BINDING_KEY, forgetSupabaseSession, getDeviceSyncProvider, signInToSupabase } from './deviceSyncProviders';
import { workspaceTables } from './workspace';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('restores the Supabase session and sends the JWT to the workspace RPC after reconnecting', async () => {
  const projectUrl = 'https://pacer.supabase.co';
  const publishableKey = 'sb_publishable_test';
  const account = { id: '11111111-1111-4111-8111-111111111111', email: 'pacer@example.test', aud: 'authenticated' };
  const workspaceId = '22222222-2222-4222-8222-222222222222';
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => btoa(JSON.stringify(value)).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: account.id, exp: now + 3600 })}.dGVzdA`;
  const records = Object.fromEntries([...workspaceTables, 'preferences'].map((table) => [table, []]));
  const send = vi.fn(async (input, options) => {
    const url = new URL(input);
    expect(url.origin).toBe(projectUrl);
    const headers = new Headers(options.headers);
    expect(headers.get('apikey')).toBe(publishableKey);
    expect(options.redirect).toBe('error');
    if (url.pathname === '/auth/v1/token') {
      expect(url.searchParams.get('grant_type')).toBe('password');
      expect(JSON.parse(options.body)).toMatchObject({ email: account.email, password: 'fixture-password' });
      return Response.json({ access_token: token, refresh_token: 'fixture-refresh', expires_in: 3600, user: account });
    }
    expect(url.pathname).toBe('/rest/v1/rpc/sync_device_workspace');
    expect(headers.get('authorization')).toBe(`Bearer ${token}`);
    expect(headers.get('content-profile')).toBe('pacer_sync');
    return Response.json({ workspace_id: workspaceId, records, accepted: [], conflicts: [] });
  });
  vi.stubGlobal('fetch', send);

  const connection = await signInToSupabase({ projectUrl, publishableKey, email: account.email, password: 'fixture-password' });
  expect(connection).toMatchObject({ workspaceId, email: account.email });
  expect(connection).not.toHaveProperty('password');
  localStorage.setItem(DEVICE_BINDING_KEY, JSON.stringify(connection));
  expect(JSON.parse(localStorage.getItem('pacer-supabase-session-' + connection.sessionId))).toMatchObject({
    access_token: token, refresh_token: 'fixture-refresh',
  });

  const transport = getDeviceSyncProvider(connection)(connection);
  try {
    await expect(transport.exchange([], new AbortController().signal)).resolves.toMatchObject({ workspace_id: workspaceId, records });
    expect(send).toHaveBeenCalledTimes(3);
  } finally {
    await transport.close();
  }
  forgetSupabaseSession(connection);
  expect(Object.keys(localStorage)).toEqual([DEVICE_BINDING_KEY]);
});

it('rejects an acknowledgement from an older server that discarded the timer log', async () => {
  const records = Object.fromEntries([...workspaceTables, 'preferences'].map((table) => [table, []]));
  records.events.push({ value: { id: 8, work_log: null }, version: 'a'.repeat(64) });
  vi.stubGlobal('fetch', async () => Response.json({ accepted: ['events/8'], conflicts: [], records }));
  const connection = { apiUrl: 'https://workspace.example.test', passcode: 'fixture' };
  const transport = getDeviceSyncProvider(connection)(connection);
  await expect(transport.exchange([
    { table: 'events', id: 8, value: { id: 8, work_log: { elapsed_seconds: 360 } } },
  ], new AbortController().signal)).rejects.toThrow('历史工时记录');
});

it.each(['tasks', 'subtasks'])('preserves local %s progress when a legacy sync service ignores it', async (table) => {
  const records = Object.fromEntries([...workspaceTables, 'preferences'].map((name) => [name, []]));
  records[table].push({ value: { id: 9 }, version: 'b'.repeat(64) });
  vi.stubGlobal('fetch', async () => Response.json({ accepted: [table + '/9'], conflicts: [], records }));
  const connection = { apiUrl: 'https://workspace.example.test', passcode: 'fixture' };
  const transport = getDeviceSyncProvider(connection)(connection);
  await expect(transport.exchange([
    { table, id: 9, value: { id: 9, remaining_minutes: 35, defer_until: '2026-12-21T10:30:00' } },
  ], new AbortController().signal)).rejects.toThrow('剩余工作量');
});
