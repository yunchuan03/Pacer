import { afterEach, describe, expect, it, vi } from 'vitest';
import * as sessions from '@/app/api/pi/sessions/route';
import * as session from '@/app/api/pi/sessions/[sessionId]/route';
import { POST as postMessage } from '@/app/api/pi/sessions/[sessionId]/messages/route';
import { POST as abortSession } from '@/app/api/pi/sessions/[sessionId]/abort/route';
import { listProfiles } from '@/lib/pi-kernel';

vi.mock('@/lib/pi-kernel', () => ({
  listProfiles: vi.fn().mockResolvedValue([{ id: 'idea-triage' }]),
  createPiSession: vi.fn(),
  deletePiSession: vi.fn(),
  getPiSessionSnapshot: vi.fn(),
  updatePiSessionProfileState: vi.fn(),
  runPiSessionTurn: vi.fn(),
  abortPiSession: vi.fn(),
}));

const request = (headers) => new Request('https://app.example.test/api/pi/sessions', { headers });

describe('Pi 会话口令校验', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['GET sessions', sessions.GET],
    ['POST sessions', sessions.POST],
    ['GET session', session.GET],
    ['PATCH session', session.PATCH],
    ['DELETE session', session.DELETE],
    ['POST message', postMessage],
    ['POST abort', abortSession],
  ])('%s 在处理会话前校验口令', async (_name, handler) => {
    vi.stubEnv('AITASK_ACCESS_PASSCODE', 'test-passcode');
    const response = await handler(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'PASSCODE_REQUIRED' });
  });

  it('拒绝错误口令，接受正确口令与本地无口令模式', async () => {
    listProfiles.mockClear();
    vi.stubEnv('AITASK_ACCESS_PASSCODE', 'test-passcode');
    expect((await sessions.GET(request({ 'X-Access-Passcode': 'wrong' }))).status).toBe(401);
    expect(listProfiles).not.toHaveBeenCalled();
    expect((await sessions.GET(request({ 'X-Access-Passcode': 'test-passcode' }))).status).toBe(200);
    expect((await sessions.GET(request({ Authorization: 'Bearer test-passcode' }))).status).toBe(200);
    vi.stubEnv('AITASK_ACCESS_PASSCODE', '');
    expect((await sessions.GET(request())).status).toBe(200);
  });
});
