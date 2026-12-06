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
