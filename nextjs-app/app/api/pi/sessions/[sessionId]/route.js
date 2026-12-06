import { NextResponse } from 'next/server';
import {
  deletePiSession,
  getPiSessionSnapshot,
  updatePiSessionProfileState,
} from '@/lib/pi-kernel';
import { rejectUnauthorizedPiRequest } from '@/lib/pi-kernel/passcodeAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function resolveSessionId(routeContext) {
  const params = await routeContext?.params;
  const sessionId = params?.sessionId;
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null;
}

function isNotFoundError(error) {
  const status = error?.status ?? error?.statusCode;
  if (status === 404) {
    return true;
  }
  return /not found|不存在/i.test(String(error?.message || ''));
}

export async function GET(request, routeContext) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  const sessionId = await resolveSessionId(routeContext);
  if (!sessionId) {
    return NextResponse.json({ error: '缺少 sessionId 参数' }, { status: 400 });
  }

  try {
    const snapshot = await getPiSessionSnapshot(sessionId);
    if (!snapshot) {
      return NextResponse.json({ error: `会话不存在: ${sessionId}` }, { status: 404 });
    }
    return NextResponse.json(snapshot, { status: 200 });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json({ error: error?.message || '会话不存在' }, { status: 404 });
    }
    return NextResponse.json(
      { error: error?.message || '获取会话快照失败' },
      { status: 500 }
    );
  }
}

export async function PATCH(request, routeContext) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  const sessionId = await resolveSessionId(routeContext);
  if (!sessionId) {
    return NextResponse.json({ error: '缺少 sessionId 参数' }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
  }

  const profileState = body?.profileState;
  if (!profileState || typeof profileState !== 'object' || Array.isArray(profileState)) {
    return NextResponse.json({ error: 'profileState 必须为 JSON 对象' }, { status: 400 });
  }

  try {
    const snapshot = await updatePiSessionProfileState(sessionId, profileState);
    if (!snapshot) {
      return NextResponse.json({ error: `会话不存在: ${sessionId}` }, { status: 404 });
    }
    return NextResponse.json(snapshot, { status: 200 });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json({ error: error?.message || '会话不存在' }, { status: 404 });
    }
    return NextResponse.json(
      { error: error?.message || '更新会话状态失败' },
      { status: error?.statusCode || 500 }
    );
  }
}

export async function DELETE(request, routeContext) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  const sessionId = await resolveSessionId(routeContext);
  if (!sessionId) {
    return NextResponse.json({ error: '缺少 sessionId 参数' }, { status: 400 });
  }

  try {
    await deletePiSession(sessionId);
    return NextResponse.json({ deleted: true }, { status: 200 });
  } catch (error) {
    if (isNotFoundError(error)) {
      return NextResponse.json({ deleted: true }, { status: 200 });
    }
    return NextResponse.json(
      { error: error?.message || '删除会话失败' },
      { status: 500 }
    );
  }
}
