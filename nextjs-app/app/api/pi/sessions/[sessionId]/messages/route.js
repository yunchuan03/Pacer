import { NextResponse } from 'next/server';
import {
  abortPiSession,
  getPiSessionSnapshot,
  runPiSessionTurn,
} from '@/lib/pi-kernel';
import { rejectUnauthorizedPiRequest } from '@/lib/pi-kernel/passcodeAuth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

async function resolveSessionId(routeContext) {
  const params = await routeContext?.params;
  const sessionId = params?.sessionId;
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null;
}

function formatSseEvent(eventName, payload) {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload ?? {})}\n\n`;
}

function extractEventPayload(evt) {
  if (evt.data && typeof evt.data === 'object' && !Array.isArray(evt.data)) {
    return evt.data;
  }
  const { type: _type, event: _event, ...rest } = evt;
  return rest;
}

export async function POST(request, routeContext) {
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

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: '请求体必须为 JSON 对象' }, { status: 400 });
  }

  const { message, context = {}, mode = 'prompt' } = body;

  if (typeof message !== 'string' || !message.trim()) {
    return NextResponse.json({ error: 'message 不能为空' }, { status: 400 });
  }

  if (mode !== 'prompt' && mode !== 'steer') {
    return NextResponse.json({ error: `不支持的 mode: ${mode}` }, { status: 400 });
  }

  let existingSnapshot;
  try {
    existingSnapshot = await getPiSessionSnapshot(sessionId);
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || '查询会话失败' },
      { status: 500 }
    );
  }

  if (!existingSnapshot) {
    return NextResponse.json({ error: `会话不存在: ${sessionId}` }, { status: 404 });
  }

  const normalizedContext =
    context && typeof context === 'object' && !Array.isArray(context) ? context : {};

  const encoder = new TextEncoder();
  let closed = false;
  let finished = false;

  const stream = new ReadableStream({
    start(controller) {
      let sentSession = false;
      let sentTerminal = false;

      const sendEvent = (eventName, payload) => {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(formatSseEvent(eventName, payload)));
        } catch {
          closed = true;
        }
      };

      const closeStream = () => {
        if (closed) {
          return;
        }
        closed = true;
        try {
          controller.close();
        } catch {
          // 流已关闭时安全忽略
        }
      };

      const handleAbort = () => {
        if (!finished) {
          Promise.resolve(abortPiSession(sessionId)).catch(() => {});
        }
        closeStream();
      };

      if (request.signal) {
        if (request.signal.aborted) {
          handleAbort();
          return;
        }
        request.signal.addEventListener('abort', handleAbort, { once: true });
      }

      sendEvent('session', {
        sessionId: existingSnapshot.sessionId || sessionId,
        profileId: existingSnapshot.profileId,
      });
      sentSession = true;

      const onEvent = (evt) => {
        if (!evt || typeof evt !== 'object' || closed) {
          return;
        }
        const eventName = evt.type || evt.event;
        if (!eventName) {
          return;
        }
        if (eventName === 'session') {
          if (sentSession) {
            return;
          }
          sentSession = true;
        }
        if (eventName === 'done' || eventName === 'error') {
          sentTerminal = true;
        }
        sendEvent(eventName, extractEventPayload(evt));
      };

      (async () => {
        try {
          const turnResult = await runPiSessionTurn({
            sessionId,
            message,
            context: normalizedContext,
            mode,
            onEvent,
          });

          if (!sentTerminal && !closed && !request.signal?.aborted) {
            const latestSnapshot =
              turnResult?.snapshot ||
              (turnResult && turnResult.sessionId ? turnResult : null) ||
              (await getPiSessionSnapshot(sessionId));
            sendEvent('done', { snapshot: latestSnapshot });
            sentTerminal = true;
          }
        } catch (error) {
          if (!sentTerminal && !closed && !request.signal?.aborted) {
            sendEvent('error', {
              message: error?.message || '处理 Pi 会话消息失败',
            });
            sentTerminal = true;
          }
        } finally {
          finished = true;
          request.signal?.removeEventListener?.('abort', handleAbort);
          closeStream();
        }
      })();
    },
    cancel() {
      if (!finished) {
        Promise.resolve(abortPiSession(sessionId)).catch(() => {});
      }
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: SSE_HEADERS,
  });
}
