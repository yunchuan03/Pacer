import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePiAgent } from './usePiAgent';
import { getStoredPasscode, setStoredPasscode } from '@/services/passcodeSession';

function createSseStreamFromChunks(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('usePiAgent', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    setStoredPasscode('');
  });

  it('keeps a failed prompt for an explicit retry with refreshed model settings', async () => {
    const session = { ok: true, json: async () => ({ sessionId: 's1', messages: [] }) };
    const request = vi.fn().mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: '请先配置模型' }) })
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ ok: true, body: createSseStreamFromChunks([]) });
    global.fetch = request;
    const { result } = renderHook(() => usePiAgent({ profileId: 'plan-clarifier' }));
    await act(async () => { await result.current.sendMessage('帮我想第一步', { goal: '学画画' }); });
    expect(result.current.failedPrompt).toBe('帮我想第一步');
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => { await result.current.retryPrompt(); });
    expect(request).toHaveBeenCalledTimes(4);
    expect(JSON.parse(request.mock.calls[2][1].body).initialMessages).toBeUndefined();
    expect(JSON.parse(request.mock.calls[3][1].body)).toMatchObject({ message: '帮我想第一步', context: { goal: '学画画' } });
    expect(result.current.messages.filter((item) => item.role === 'user')).toHaveLength(1);
    expect(result.current.retryPrompt).toBeNull();
  });

  it('startSession 调用 POST /api/pi/sessions 并初始化状态', async () => {
    const snapshot = {
      sessionId: 'sess-1',
      profileId: 'plan-clarifier',
      userId: 7,
      status: 'idle',
      messages: [],
      profileState: { readyForApproval: false, turnCount: 0 },
      createdAt: 1000,
      updatedAt: 1000,
    };

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => snapshot,
    });
    global.fetch = fetchMock;

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 7,
        initialProfileState: { readyForApproval: false, turnCount: 0 },
      })
    );

    await act(async () => {
      await result.current.startSession({ goal: '学习 Rust' });
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/pi/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileId: 'plan-clarifier',
        userId: 7,
        context: { goal: '学习 Rust' },
      }),
    });
    expect(result.current.sessionId).toBe('sess-1');
    expect(result.current.status).toBe('idle');
    expect(result.current.profileState).toEqual({ readyForApproval: false, turnCount: 0 });
  });

  it('sendMessage 自动建会话并正确解析跨 chunk 的 SSE 事件流与快照对齐', async () => {
    const initialSnapshot = {
      sessionId: 'sess-stream',
      profileId: 'plan-clarifier',
      userId: 1,
      status: 'idle',
      messages: [],
      profileState: { clarifiedSummary: '', readyForApproval: false },
    };

    const finalSnapshot = {
      sessionId: 'sess-stream',
      profileId: 'plan-clarifier',
      userId: 1,
      status: 'idle',
      messages: [
        { id: 'u1', role: 'user', content: '我想做个学习计划' },
        { id: 'a1', role: 'assistant', content: '你好！请告诉我你当前的基础。' },
      ],
      profileState: {
        clarifiedSummary: '已明确初步学习方向',
        readyForApproval: true,
      },
    };

    // 刻意在 event/data 中间以及 \n\n 边界处切分 chunk
    const chunks = [
      'event: session\ndata: {"sessionId":"sess-stream","profileId":"plan-clarifier"}\n\n',
      'event: text_del',
      'ta\ndata: {"delta":"你好！","messageId":"a1"}\n',
      '\nevent: tool_start\ndata: {"toolName":"update_plan_brief"}\n\nevent: state_',
      'update\ndata: {"profileState":{"clarifiedSummary":"整理中","readyForApproval":false}}\n\n',
      'event: tool_end\ndata: {"toolName":"update_plan_brief","isError":false}\n\n',
      'event: text_delta\ndata: {"delta":"请告诉我你当前的基础。","messageId":"a1"}\n\n',
      `event: done\ndata: ${JSON.stringify({ snapshot: finalSnapshot })}\n\n`,
    ];

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => initialSnapshot,
      })
      .mockResolvedValueOnce({
        ok: true,
        body: createSseStreamFromChunks(chunks),
      });
    global.fetch = fetchMock;

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        userId: 1,
        initialProfileState: { clarifiedSummary: '', readyForApproval: false },
      })
    );

    await act(async () => {
      await result.current.sendMessage(
        '我想做个学习计划',
        { goal: '学 TypeScript' },
        { mode: 'steer' }
      );
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/pi/sessions/sess-stream/messages');
    const messageRequest = fetchMock.mock.calls[1][1];
    expect(messageRequest.method).toBe('POST');
    expect(JSON.parse(messageRequest.body)).toEqual({
      message: '我想做个学习计划',
      context: { goal: '学 TypeScript' },
      mode: 'steer',
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.activeTool).toBeNull();
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();
    expect(result.current.profileState).toEqual({
      clarifiedSummary: '已明确初步学习方向',
      readyForApproval: true,
    });
    expect(result.current.messages).toEqual([
      { id: 'u1', role: 'user', content: '我想做个学习计划', createdAt: undefined, isStreaming: false },
      {
        id: 'a1',
        role: 'assistant',
        content: '你好！请告诉我你当前的基础。',
        createdAt: undefined,
        isStreaming: false,
      },
    ]);
  });

  it('灵感梳理在创建会话时发送设备时区，消息请求沿用原有上下文', async () => {
    setStoredPasscode('test-passcode');
    const snapshot = { sessionId: 'triage', messages: [], status: 'idle' };
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => snapshot })
      .mockResolvedValueOnce({
        ok: true,
        body: createSseStreamFromChunks([
          `event: done\ndata: ${JSON.stringify({ snapshot })}\n\n`,
        ]),
      });
    const { result } = renderHook(() => usePiAgent({ profileId: 'idea-triage', userId: 1 }));

    await act(async () => {
      await result.current.sendMessage('确认建立', { source: 'mobile-triage' });
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    const [[sessionUrl, sessionRequest], [url, request]] = global.fetch.mock.calls;
    expect(sessionUrl).toBe('/api/pi/sessions');
    expect(sessionRequest.headers['X-Access-Passcode']).toBe('test-passcode');
    expect(JSON.parse(sessionRequest.body).context).toEqual({
      source: 'mobile-triage',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(url).toBe('/api/pi/sessions/triage/messages');
    expect(request.headers['X-Access-Passcode']).toBe('test-passcode');
    expect(JSON.parse(request.body).context).toEqual({
      source: 'mobile-triage',
    });
  });

  it('Pi 接口拒绝旧口令时清除缓存并触发重新解锁', async () => {
    setStoredPasscode('old-passcode');
    global.fetch = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: 'PASSCODE_REQUIRED', detail: '访问口令无效或未提供' }),
      { status: 401 }
    ));
    const onRequired = vi.fn();
    window.addEventListener('aitask:passcode-required', onRequired);
    try {
      const { result } = renderHook(() => usePiAgent({ profileId: 'idea-triage', userId: 1 }));
      await act(async () => {
        await result.current.sendMessage('确认建立');
      });
      expect(getStoredPasscode()).toBe('');
      expect(onRequired).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBe('访问口令无效或未提供');
    } finally {
      window.removeEventListener('aitask:passcode-required', onRequired);
    }
  });

  it('实时反映流式过程中的 text_delta、tool_start 与 state_update 状态', async () => {
    const encoder = new TextEncoder();
    let streamController;
    const controllableStream = new ReadableStream({
      start(controller) {
        streamController = controller;
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-live',
          profileId: 'desktop-pet',
          status: 'idle',
          messages: [],
          profileState: { mood: 'calm' },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        body: controllableStream,
      });
    global.fetch = fetchMock;

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'desktop-pet',
        initialProfileState: { mood: 'calm' },
      })
    );

    let sendPromise;
    await act(async () => {
      sendPromise = result.current.sendMessage('摸摸头');
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      streamController.enqueue(
        encoder.encode(
          'event: text_delta\ndata: {"delta":"喵~","messageId":"m1"}\n\nevent: tool_start\ndata: {"toolName":"set_pet_mood"}\n\n'
        )
      );
      await Promise.resolve();
    });

    expect(result.current.isStreaming).toBe(true);
    expect(result.current.activeTool).toBe('set_pet_mood');
    expect(result.current.messages[1].content).toBe('喵~');
    expect(result.current.messages[1].isStreaming).toBe(true);

    await act(async () => {
      streamController.enqueue(
        encoder.encode(
          'event: state_update\ndata: {"profileState":{"mood":"happy"}}\n\nevent: tool_end\ndata: {"toolName":"set_pet_mood","isError":false}\n\nevent: done\ndata: {"snapshot":{"sessionId":"sess-live","status":"idle","messages":[{"id":"u1","role":"user","content":"摸摸头"},{"id":"m1","role":"assistant","content":"喵~ 很开心！"}],"profileState":{"mood":"happy"}}}\n\n'
        )
      );
      streamController.close();
      await sendPromise;
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.activeTool).toBeNull();
    expect(result.current.profileState).toEqual({ mood: 'happy' });
    expect(result.current.messages[1].content).toBe('喵~ 很开心！');
  });

  it('abort 中止前端信号并调用 POST /api/pi/sessions/[sessionId]/abort', async () => {
    let capturedSignal;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-abort',
          profileId: 'plan-clarifier',
          status: 'idle',
          messages: [],
          profileState: {},
        }),
      })
      .mockImplementationOnce((_url, init) => {
        capturedSignal = init.signal;
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ aborted: true }),
      });
    global.fetch = fetchMock;

    const { result } = renderHook(() => usePiAgent({ profileId: 'plan-clarifier' }));

    let pendingTurn;
    await act(async () => {
      pendingTurn = result.current.sendMessage('开始生成');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.isStreaming).toBe(true);

    await act(async () => {
      await result.current.abort();
      await pendingTurn;
    });

    expect(capturedSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/pi/sessions/sess-abort/abort', {
      method: 'POST',
    });
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.status).toBe('aborted');
    expect(result.current.error).toBeNull();
  });

  it('resetSession 删除旧会话并恢复初始状态', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-reset',
          profileId: 'plan-clarifier',
          status: 'idle',
          messages: [{ id: 'a1', role: 'assistant', content: '请问你的目标是什么？' }],
          profileState: { turnCount: 1, readyForApproval: true },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ deleted: true }),
      });
    global.fetch = fetchMock;

    const initialProfileState = { turnCount: 0, readyForApproval: false };
    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        initialProfileState,
      })
    );

    await act(async () => {
      await result.current.startSession();
    });

    expect(result.current.sessionId).toBe('sess-reset');
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.profileState).toEqual({ turnCount: 1, readyForApproval: true });

    await act(async () => {
      await result.current.resetSession();
    });

    expect(fetchMock).toHaveBeenLastCalledWith('/api/pi/sessions/sess-reset', {
      method: 'DELETE',
    });
    expect(result.current.sessionId).toBeNull();
    expect(result.current.messages).toEqual([]);
    expect(result.current.profileState).toEqual(initialProfileState);
    expect(result.current.status).toBe('idle');
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.activeTool).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('正确处理 SSE error 事件与非 2xx 响应', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-err',
          profileId: 'plan-clarifier',
          status: 'idle',
          messages: [],
          profileState: {},
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        body: createSseStreamFromChunks([
          'event: text_delta\ndata: {"delta":"部分内容","messageId":"a1"}\n\n',
          'event: error\ndata: {"message":"上游模型超时"}\n\n',
        ]),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: '服务端异常' }),
      });
    global.fetch = fetchMock;

    const { result } = renderHook(() => usePiAgent({ profileId: 'plan-clarifier' }));

    await act(async () => {
      await result.current.sendMessage('测试报错');
    });

    expect(result.current.error).toBe('上游模型超时');
    expect(result.current.status).toBe('error');
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.messages[1].content).toBe('部分内容');
    expect(result.current.messages[1].isStreaming).toBe(false);

    await act(async () => {
      await result.current.sendMessage('再次尝试');
    });

    expect(result.current.error).toBe('服务端异常');
    expect(result.current.status).toBe('error');
    expect(result.current.isStreaming).toBe(false);
  });

  it('当第二句遇到 404 会话失效时自动携带历史上下文重建会话并重试成功', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-expired',
          profileId: 'plan-clarifier',
          status: 'idle',
          messages: [],
          profileState: { turnCount: 0, readyForApproval: false },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        body: createSseStreamFromChunks([
          'event: text_delta\ndata: {"delta":"请问你目前的基础如何？","messageId":"a1"}\n\n',
          'event: done\ndata: {"snapshot":{"sessionId":"sess-expired","status":"idle","messages":[{"id":"u1","role":"user","content":"我想学 Go"},{"id":"a1","role":"assistant","content":"请问你目前的基础如何？"}],"profileState":{"turnCount":1,"clarifiedSummary":"计划学习 Go","readyForApproval":false}}}\n\n',
        ]),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: '会话不存在: sess-expired' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-recreated',
          profileId: 'plan-clarifier',
          status: 'idle',
          messages: [
            { id: 'u1', role: 'user', content: '我想学 Go' },
            { id: 'a1', role: 'assistant', content: '请问你目前的基础如何？' },
          ],
          profileState: { turnCount: 1, clarifiedSummary: '计划学习 Go', readyForApproval: false },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        body: createSseStreamFromChunks([
          'event: text_delta\ndata: {"delta":"明白，已为你补齐 Go 并发实战路径。","messageId":"a2"}\n\n',
          'event: done\ndata: {"snapshot":{"sessionId":"sess-recreated","status":"idle","messages":[{"id":"u1","role":"user","content":"我想学 Go"},{"id":"a1","role":"assistant","content":"请问你目前的基础如何？"},{"id":"u2","role":"user","content":"有 Python 经验"},{"id":"a2","role":"assistant","content":"明白，已为你补齐 Go 并发实战路径。"}],"profileState":{"turnCount":2,"clarifiedSummary":"有 Python 经验，计划学习 Go 并发实战","readyForApproval":true}}}\n\n',
        ]),
      });
    global.fetch = fetchMock;

    const { result } = renderHook(() =>
      usePiAgent({
        profileId: 'plan-clarifier',
        initialProfileState: { turnCount: 0, readyForApproval: false },
      })
    );

    await act(async () => {
      await result.current.sendMessage('我想学 Go', { goal: '学 Go' });
    });

    expect(result.current.sessionId).toBe('sess-expired');

    await act(async () => {
      await result.current.sendMessage('有 Python 经验', { goal: '学 Go' });
    });

    expect(result.current.error).toBeNull();
    expect(result.current.sessionId).toBe('sess-recreated');
    expect(result.current.profileState).toEqual({
      turnCount: 2,
      clarifiedSummary: '有 Python 经验，计划学习 Go 并发实战',
      readyForApproval: true,
    });
    expect(result.current.messages).toHaveLength(4);

    const recreateCall = fetchMock.mock.calls[3];
    expect(recreateCall[0]).toBe('/api/pi/sessions');
    const recreateBody = JSON.parse(recreateCall[1].body);
    expect(recreateBody.initialMessages).toEqual([
      { role: 'user', content: '我想学 Go', createdAt: undefined },
      { role: 'assistant', content: '请问你目前的基础如何？', createdAt: undefined },
    ]);
    expect(recreateBody.initialProfileState).toEqual({
      turnCount: 1,
      clarifiedSummary: '计划学习 Go',
      readyForApproval: false,
    });

    expect(fetchMock.mock.calls[4][0]).toBe('/api/pi/sessions/sess-recreated/messages');
  });

  it('过滤工具调用产生的无文本空气泡，仅保留有内容的消息', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          sessionId: 'sess-tool',
          profileId: 'idea-triage',
          status: 'idle',
          messages: [],
          profileState: {},
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        body: createSseStreamFromChunks([
          'event: tool_start\ndata: {"toolName":"list_projects"}\n\n',
          'event: tool_end\ndata: {"toolName":"list_projects","isError":false}\n\n',
          'event: text_delta\ndata: {"delta":"整理完毕。","messageId":"a2"}\n\n',
          'event: done\ndata: {"snapshot":{"sessionId":"sess-tool","status":"idle","messages":[{"id":"u1","role":"user","content":"查下项目"},{"id":"a1","role":"assistant","content":"","toolCalls":[{"id":"tc1","name":"list_projects"}]},{"id":"a2","role":"assistant","content":"整理完毕。"}],"profileState":{}}}\n\n',
        ]),
      });
    global.fetch = fetchMock;

    const { result } = renderHook(() => usePiAgent({ profileId: 'idea-triage' }));

    await act(async () => {
      await result.current.sendMessage('查下项目');
    });

    expect(result.current.messages).toEqual([
      { id: 'u1', role: 'user', content: '查下项目', createdAt: undefined, isStreaming: false },
      { id: 'a2', role: 'assistant', content: '整理完毕。', createdAt: undefined, isStreaming: false },
    ]);
  });
});
