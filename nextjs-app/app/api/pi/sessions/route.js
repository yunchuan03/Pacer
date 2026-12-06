import { NextResponse } from 'next/server';
import { createPiSession, listProfiles } from '@/lib/pi-kernel';
import { rejectUnauthorizedPiRequest } from '@/lib/pi-kernel/passcodeAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveHttpStatus(error) {
  const explicitStatus = error?.status ?? error?.statusCode;
  if (typeof explicitStatus === 'number' && explicitStatus >= 400 && explicitStatus < 600) {
    return explicitStatus;
  }
  const message = String(error?.message || '');
  if (/unknown|not found|未知|不存在/i.test(message)) {
    return 404;
  }
  if (/required|invalid|missing|缺少|无效/i.test(message)) {
    return 400;
  }
  return 500;
}

export async function GET(request) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  try {
    const profiles = await listProfiles();
    return NextResponse.json({ profiles: Array.isArray(profiles) ? profiles : [] }, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || '获取 Pi Profile 列表失败' },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: '无效的 JSON 请求体' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: '请求体必须为 JSON 对象' }, { status: 400 });
  }

  const {
    profileId,
    userId = 1,
    context = {},
    initialMessages = [],
    initialProfileState = null,
  } = body;

  if (typeof profileId !== 'string' || !profileId.trim()) {
    return NextResponse.json({ error: '缺少必填字段 profileId' }, { status: 400 });
  }

  const normalizedProfileId = profileId.trim();

  try {
    const profiles = await listProfiles();
    if (
      Array.isArray(profiles) &&
      profiles.length > 0 &&
      !profiles.some((profile) => profile?.id === normalizedProfileId)
    ) {
      return NextResponse.json(
        { error: `未知的 profileId: ${normalizedProfileId}` },
        { status: 404 }
      );
    }

    const normalizedContext =
      context && typeof context === 'object' && !Array.isArray(context) ? context : {};
    const normalizedInitialMessages = Array.isArray(initialMessages) ? initialMessages : [];
    const normalizedInitialProfileState =
      initialProfileState &&
      typeof initialProfileState === 'object' &&
      !Array.isArray(initialProfileState)
        ? initialProfileState
        : null;

    const snapshot = await createPiSession({
      profileId: normalizedProfileId,
      userId: userId ?? 1,
      context: normalizedContext,
      initialMessages: normalizedInitialMessages,
      initialProfileState: normalizedInitialProfileState,
    });

    if (!snapshot) {
      return NextResponse.json(
        { error: `未知的 profileId: ${normalizedProfileId}` },
        { status: 404 }
      );
    }

    return NextResponse.json(snapshot, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || '创建 Pi 会话失败' },
      { status: resolveHttpStatus(error) }
    );
  }
}
