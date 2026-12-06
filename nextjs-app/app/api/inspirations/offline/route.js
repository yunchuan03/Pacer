import { NextResponse } from 'next/server';
import { getBackendBaseUrl } from '@/lib/pi-kernel/configResolver';
import { rejectUnauthorizedPiRequest } from '@/lib/pi-kernel/passcodeAuth';

export const runtime = 'nodejs';

export async function POST(request) {
  const rejection = rejectUnauthorizedPiRequest(request);
  if (rejection) return rejection;

  const key = request.headers.get('Idempotency-Key');
  if (!key || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(key)) {
    return NextResponse.json({ detail: '缺少有效的同步编号' }, { status: 400 });
  }
  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': key,
    'X-User-Id': request.headers.get('X-User-Id') || '1',
  };
  const passcode = request.headers.get('X-Access-Passcode');
  if (passcode) headers['X-Access-Passcode'] = passcode;

  try {
    const upstream = await fetch(`${getBackendBaseUrl()}/inspirations`, {
      method: 'POST',
      headers,
      body: await request.text(),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ detail: '同步服务暂时不可用' }, { status: 502 });
  }
}
