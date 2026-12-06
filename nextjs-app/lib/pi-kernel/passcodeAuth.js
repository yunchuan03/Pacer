import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

const digest = (value) => createHash('sha256').update(value).digest();

export function rejectUnauthorizedPiRequest(request) {
  const expected = (process.env.AITASK_ACCESS_PASSCODE || '').trim();
  if (!expected) {
    return null;
  }

  const provided =
    request.headers.get('X-Access-Passcode')?.trim() ||
    request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (provided && timingSafeEqual(digest(provided), digest(expected))) {
    return null;
  }

  return NextResponse.json(
    { detail: '访问口令无效或未提供', code: 'PASSCODE_REQUIRED' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } }
  );
}
