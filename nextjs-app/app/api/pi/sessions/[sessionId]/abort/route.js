import { NextResponse } from 'next/server';
import { abortPiSession } from '@/lib/pi-kernel';
import { rejectUnauthorizedPiRequest } from '@/lib/pi-kernel/passcodeAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function resolveSessionId(routeContext) {
  const params = await routeContext?.params;
  const sessionId = params?.sessionId;
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null;
}

export async function POST(request, routeContext) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  const sessionId = await resolveSessionId(routeContext);
  if (!sessionId) {
    return NextResponse.json({ error: '缺少 sessionId 参数' }, { status: 400 });
  }

  try {
    const result = await abortPiSession(sessionId);
    const aborted = typeof result === 'boolean' ? result : Boolean(result?.aborted);
    return NextResponse.json({ aborted }, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || '中止会话失败' },
      { status: 500 }
    );
  }
}
