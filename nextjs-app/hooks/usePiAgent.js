'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AI_CONVERSATIONS_CLEARED_EVENT,
  aiDraftKeys,
  compactConversationSnapshot,
  readAiJson,
  writeAiJson,
  clearAiJson,
} from '@/utils/aiDraftStore';
import {
  fetchCloudState,
  saveCloudState,
  scheduleCloudStateSave,
} from '@/services/syncService';
import useForegroundSync from '@/hooks/useForegroundSync';
import {
  clearStoredPasscode,
  getStoredPasscode,
  notifyPasscodeRequired,
} from '@/services/passcodeSession';

function isClearedCloudPayload(payload) {
  return Boolean(payload && typeof payload === 'object' && payload.cleared === true);
}

function cloneProfileState(state) {
  if (!state || typeof state !== 'object') {
    return {};
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(state);
    } catch {
      return { ...state };
    }
  }
  return JSON.parse(JSON.stringify(state));
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }
  return messages.reduce((acc, msg, index) => {
    const content = typeof msg?.content === 'string' ? msg.content : '';
    if (!content.trim()) {
      return acc;
    }
    acc.push({
      id: msg?.id || `msg-${index}`,
      role: msg?.role || 'assistant',
      content,
      createdAt: msg?.createdAt,
      isStreaming: false,
    });
    return acc;
  }, []);
}

function parseSseBlock(rawBlock) {
  const lines = rawBlock.split('\n');
  let eventName = 'message';
  const dataLines = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) {
      continue;
    }
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim() || 'message';
      continue;
    }
    if (line.startsWith('data:')) {
      const rawValue = line.slice(5);
      dataLines.push(rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  const rawData = dataLines.join('\n');
  try {
    return { eventName, data: JSON.parse(rawData) };
  } catch {
    return { eventName, data: { raw: rawData } };
  }
}

async function consumeSseStream(response, onEvent) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (const block of normalized.split('\n\n')) {
      if (!block.trim()) continue;
      const parsed = parseSseBlock(block);
      if (parsed) {
        onEvent(parsed.eventName, parsed.data);
      }
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const flushCompleteBlocks = () => {
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      if (!block.trim()) continue;
      const parsed = parseSseBlock(block);
      if (parsed) {
        onEvent(parsed.eventName, parsed.data);
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    const chunkText = decoder.decode(value, { stream: true });
    buffer += chunkText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    flushCompleteBlocks();
  }

  const trailing = decoder.decode();
  if (trailing) {
    buffer += trailing.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    flushCompleteBlocks();
  }

  if (buffer.trim()) {
    const parsed = parseSseBlock(buffer);
    if (parsed) {
      onEvent(parsed.eventName, parsed.data);
    }
  }
}

async function fetchPi(url, options) {
  const passcode = getStoredPasscode();
  const response = await fetch(
    url,
    passcode
      ? { ...options, headers: { ...options.headers, 'X-Access-Passcode': passcode } }
      : options
  );
  if (response.status === 401) {
    const data = await response.clone().json().catch(() => null);
    if (data?.code === 'PASSCODE_REQUIRED' && getStoredPasscode() === passcode) {
      clearStoredPasscode();
      notifyPasscodeRequired({ url, detail: data.detail });
    }
  }
  return response;
}

async function extractErrorMessage(response, fallbackMessage) {
  try {
    const data = await response.json();
    if (data?.error) {
      return data.error;
    }
    if (data?.message) {
      return data.message;
    }
    if (data?.detail) {
      return data.detail;
    }
  } catch {
    // 非 JSON 错误响应时使用兜底提示
  }
  return `${fallbackMessage} (${response.status})`;
}

export function usePiAgent({
  profileId,
  userId = 1,
  initialProfileState = {},
  persistConversation = false,
  clearOnProjectCreated = true,
} = {}) {
  const initialProfileStateRef = useRef(initialProfileState);
  initialProfileStateRef.current = initialProfileState;
  const conversationKey = persistConversation
    ? aiDraftKeys.conversation(profileId, userId)
    : null;
  const conversationKeyRef = useRef(conversationKey);
  conversationKeyRef.current = conversationKey;

  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [profileState, setProfileState] = useState(() => cloneProfileState(initialProfileState));
  const [status, setStatus] = useState('idle');
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeTool, setActiveTool] = useState(null);
  const [error, setError] = useState(null);

  const sessionIdRef = useRef(null);
  const messagesRef = useRef([]);
  const lastPrompt = useRef(null);
  const profileStateRef = useRef(cloneProfileState(initialProfileState));
  const activeControllersRef = useRef(new Set());
  const startPromiseRef = useRef(null);
  const isStreamingRef = useRef(false);
  const lastSavedAtRef = useRef(0);
  const persistDirtyRef = useRef(false);

  messagesRef.current = messages;
  profileStateRef.current = profileState;
  isStreamingRef.current = isStreaming;

  const applyStoredConversation = useCallback((stored, { fallbackSavedAt = 0 } = {}) => {
    if (!stored || typeof stored !== 'object') {
      return false;
    }
    const storedMessages = normalizeMessages(stored.messages);
    const hasCompletedTurn = storedMessages.some(
      (msg) => msg.role === 'assistant' && msg.content.trim().length > 0
    );
    // A cleared triage chat may still own the candidate list. It has no server session.
    const itemsOnly = stored.profileId === 'idea-triage' && !stored.sessionId &&
      Array.isArray(stored.messages) && stored.messages.length === 0;
    if (!hasCompletedTurn && !itemsOnly) {
      return false;
    }
    const effectiveSavedAt = Number(stored.savedAt) || Number(fallbackSavedAt) || 0;
    lastSavedAtRef.current = Math.max(lastSavedAtRef.current, effectiveSavedAt);
    sessionIdRef.current = stored.sessionId || null;
    setSessionId(sessionIdRef.current);
    setMessages(storedMessages.map((msg) => ({ ...msg, isStreaming: false })));
    if (stored.profileState && typeof stored.profileState === 'object') {
      setProfileState(stored.profileState);
    }
    setStatus('idle');
    return true;
  }, []);

  const syncConversationFromCloud = useCallback(async () => {
    const key = conversationKeyRef.current;
    if (!key || isStreamingRef.current) {
      return false;
    }
    const remote = await fetchCloudState(key);
    if (key !== conversationKeyRef.current || isStreamingRef.current) return false;
    const remotePayload = remote?.payload;
    if (!remotePayload || typeof remotePayload !== 'object') {
      return false;
    }
    const remoteSavedAt =
      Number(remote.client_updated_at) ||
      Number(remotePayload.clearedAt) ||
      Number(remotePayload.savedAt) ||
      0;

    // 处理另一端手动清空产生的云端墓碑：只要清空时间戳更新于本地已知状态，立刻同步清空本端
    if (isClearedCloudPayload(remotePayload)) {
      if (lastSavedAtRef.current > 0 && remoteSavedAt <= lastSavedAtRef.current) {
        return false;
      }
      const hasLocalData =
        (Array.isArray(messagesRef.current) && messagesRef.current.length > 0) ||
        Boolean(sessionIdRef.current) ||
        Boolean(readAiJson(key));
      lastSavedAtRef.current = Math.max(lastSavedAtRef.current, remoteSavedAt);
      persistDirtyRef.current = false;
      clearAiJson(key);
      if (!hasLocalData) {
        return false;
      }
      sessionIdRef.current = null;
      setSessionId(null);
      setMessages([]);
      setProfileState(cloneProfileState(initialProfileStateRef.current));
      setStatus('idle');
      setActiveTool(null);
      setError(null);
      return true;
    }

    const hasLocalMessages = Array.isArray(messagesRef.current) && messagesRef.current.length > 0;
    if ((hasLocalMessages || lastSavedAtRef.current > 0) && remoteSavedAt <= lastSavedAtRef.current) {
      return false;
    }
    const applied = applyStoredConversation(remotePayload, { fallbackSavedAt: remoteSavedAt });
    if (applied) {
      const compacted = compactConversationSnapshot({
        ...remotePayload,
        profileId,
        userId,
        savedAt: remoteSavedAt || Date.now(),
      });
      if (compacted) {
        writeAiJson(key, compacted);
      }
    }
    return applied;
  }, [applyStoredConversation, profileId, userId]);

  useForegroundSync(syncConversationFromCloud, {
    enabled: Boolean(conversationKey),
    pollIntervalMs: 8000,
  });

  const abortActiveRequests = useCallback(() => {
    for (const controller of activeControllersRef.current) {
      controller.abort();
    }
    activeControllersRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      abortActiveRequests();
    };
  }, [abortActiveRequests]);

  // 恢复上次未完成的对话（优先本地零延迟恢复，再静默比对云端同步较新会话）
  useEffect(() => {
    if (!conversationKey) {
      return undefined;
    }
    const stored = readAiJson(conversationKey);
    if (stored) {
      const applied = applyStoredConversation(stored);
      if (!applied) {
        // 只有半截提问、没有 AI 回复的会话不值得恢复
        clearAiJson(conversationKey);
      }
    }

    let cancelled = false;
    void (async () => {
      if (cancelled) {
        return;
      }
      await syncConversationFromCloud();
    })();

    return () => {
      cancelled = true;
    };
  }, [applyStoredConversation, conversationKey, syncConversationFromCloud]);

  // 单项目创建成功后，仅按需清空订阅了自动清理的对话（如 plan-clarifier）；
  // 灵感梳理（clearOnProjectCreated: false）由用户手动清空，绝不自动清空。
  useEffect(() => {
    if (!conversationKey || !clearOnProjectCreated || typeof window === 'undefined') {
      return undefined;
    }
    const handleCleared = (event) => {
      const clearedKeys = event?.detail?.clearedKeys;
      if (Array.isArray(clearedKeys) && !clearedKeys.includes(conversationKey)) {
        return;
      }
      if (readAiJson(conversationKey)) {
        return;
      }
      persistDirtyRef.current = false;
      sessionIdRef.current = null;
      setSessionId(null);
      setMessages([]);
      setProfileState(cloneProfileState(initialProfileStateRef.current));
      setStatus('idle');
      setActiveTool(null);
      setError(null);
    };
    window.addEventListener(AI_CONVERSATIONS_CLEARED_EVENT, handleCleared);
    return () => window.removeEventListener(AI_CONVERSATIONS_CLEARED_EVENT, handleCleared);
  }, [clearOnProjectCreated, conversationKey]);

  // 仅当对话或画像状态发生真实变更时才写入本地与云端，避免首屏恢复时反向重放写入风暴
  useEffect(() => {
    if (!conversationKey || isStreaming || !persistDirtyRef.current) {
      return;
    }
    const settledMessages = (Array.isArray(messages) ? messages : []).filter(
      (msg) => msg && !msg.isStreaming && typeof msg.content === 'string'
    );
    if (settledMessages.length === 0 && profileId !== 'idea-triage') {
      persistDirtyRef.current = false;
      return;
    }
    persistDirtyRef.current = false;
    const savedAt = Math.max(Date.now(), lastSavedAtRef.current + 1);
    lastSavedAtRef.current = savedAt;
    const snapshot = compactConversationSnapshot({
      sessionId: sessionIdRef.current,
      profileId,
      userId,
      messages: settledMessages,
      profileState: profileStateRef.current,
      savedAt,
    });
    if (!snapshot) {
      return;
    }
    writeAiJson(conversationKey, snapshot);
    scheduleCloudStateSave(conversationKey, snapshot, {
      delayMs: 500,
      clientUpdatedAt: savedAt,
    });
  }, [conversationKey, messages, profileId, profileState, userId, isStreaming]);

  const finalizeStreamingPlaceholder = useCallback((placeholderId) => {
    setMessages((prev) =>
      prev.reduce((acc, msg) => {
        if (msg.id !== placeholderId) {
          acc.push(msg);
          return acc;
        }
        if (msg.content) {
          acc.push({ ...msg, isStreaming: false });
        }
        return acc;
      }, [])
    );
  }, []);

  const startSession = useCallback(
    async (context = {}, options = {}) => {
      if (startPromiseRef.current) {
        return startPromiseRef.current;
      }

      const {
        initialMessages,
        initialProfileState: seedProfileState,
        preserveLocalState = false,
      } = options || {};

      const promise = (async () => {
        setError(null);
        const requestPayload = {
          profileId,
          userId,
          context:
            profileId === 'idea-triage'
              ? { ...context, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
              : context,
        };
        if (Array.isArray(initialMessages) && initialMessages.length > 0) {
          requestPayload.initialMessages = initialMessages;
        }
        if (
          seedProfileState &&
          typeof seedProfileState === 'object' &&
          !Array.isArray(seedProfileState)
        ) {
          requestPayload.initialProfileState = seedProfileState;
        }

        const response = await fetchPi('/api/pi/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestPayload),
        });

        if (!response.ok) {
          const message = await extractErrorMessage(response, '创建会话失败');
          setError(message);
          setStatus('error');
          throw new Error(message);
        }

        const snapshot = await response.json();
        const nextSessionId = snapshot?.sessionId || null;
        sessionIdRef.current = nextSessionId;
        setSessionId(nextSessionId);

        if (!preserveLocalState) {
          if (Array.isArray(snapshot?.messages)) {
            setMessages(normalizeMessages(snapshot.messages));
          }
          if (snapshot?.profileState && typeof snapshot.profileState === 'object') {
            setProfileState(snapshot.profileState);
          }
          setStatus(snapshot?.status || 'idle');
        }
        return snapshot;
      })();

      startPromiseRef.current = promise;
      try {
        return await promise;
      } finally {
        if (startPromiseRef.current === promise) {
          startPromiseRef.current = null;
        }
      }
    },
    [profileId, userId]
  );

  const sendMessage = useCallback(
    async (message, context = {}, options = {}) => {
      const mode = options?.mode === 'steer' ? 'steer' : 'prompt';
      setError(null);

      const priorMessages = options.retryHistory ?? (Array.isArray(messagesRef.current) ? messagesRef.current : [])
        .filter(
          (msg) =>
            msg &&
            (msg.role === 'user' || msg.role === 'assistant') &&
            !msg.isStreaming &&
            typeof msg.content === 'string' &&
            msg.content.trim().length > 0
        )
        .map((msg) => ({
          role: msg.role,
          content: msg.content,
          createdAt: msg.createdAt,
        }));
      const priorProfileState = cloneProfileState(profileStateRef.current);
      lastPrompt.current = { message, context, priorMessages };

      let activeSessionId = sessionIdRef.current;
      if (!activeSessionId) {
        try {
          const snapshot = await startSession(context, {
            initialMessages: priorMessages,
            initialProfileState: priorProfileState,
          });
          activeSessionId = snapshot?.sessionId || sessionIdRef.current;
        } catch {
          return null;
        }
      }

      if (!activeSessionId) {
        const missingErr = '未能获取有效的会话 ID';
        setError(missingErr);
        setStatus('error');
        return null;
      }

      if (mode !== 'steer') {
        abortActiveRequests();
      }

      const controller = new AbortController();
      activeControllersRef.current.add(controller);

      const now = Date.now();
      const suffix = Math.random().toString(36).slice(2, 8);
      const userMsgId = `user-${now}-${suffix}`;
      const assistantMsgId = `assistant-${now}-${suffix}`;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', content: message, createdAt: now },
        { id: assistantMsgId, role: 'assistant', content: '', isStreaming: true, createdAt: now },
      ]);
      setIsStreaming(true);
      setStatus('streaming');
      setActiveTool(null);

      let receivedTerminal = false;
      let doneSnapshot = null;

      const postTurnRequest = (targetSessionId) =>
        fetchPi(`/api/pi/sessions/${encodeURIComponent(targetSessionId)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message,
            context,
            mode,
          }),
          signal: controller.signal,
        });

      try {
        let response = await postTurnRequest(activeSessionId);

        if (response.status === 404 && !controller.signal.aborted) {
          sessionIdRef.current = null;
          setSessionId(null);
          try {
            const recreated = await startSession(context, {
              initialMessages: priorMessages,
              initialProfileState: priorProfileState,
              preserveLocalState: true,
            });
            const nextSessionId = recreated?.sessionId || sessionIdRef.current;
            if (nextSessionId) {
              activeSessionId = nextSessionId;
              response = await postTurnRequest(nextSessionId);
            }
          } catch (recreateErr) {
            setError(recreateErr?.message || '重建会话失败');
            setStatus('error');
            setIsStreaming(false);
            setActiveTool(null);
            finalizeStreamingPlaceholder(assistantMsgId);
            return null;
          }
        }

        if (!response.ok) {
          if (response.status === 404) {
            sessionIdRef.current = null;
            setSessionId(null);
          }
          const errMsg = await extractErrorMessage(response, '发送消息失败');
          setError(errMsg);
          setStatus('error');
          setIsStreaming(false);
          setActiveTool(null);
          finalizeStreamingPlaceholder(assistantMsgId);
          return null;
        }

        await consumeSseStream(response, (eventName, data) => {
          if (controller.signal.aborted) {
            return;
          }

          switch (eventName) {
            case 'session': {
              if (data?.sessionId) {
                sessionIdRef.current = data.sessionId;
                setSessionId(data.sessionId);
              }
              break;
            }
            case 'text_delta': {
              const delta = typeof data?.delta === 'string' ? data.delta : '';
              if (!delta) break;
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === assistantMsgId
                    ? { ...msg, content: `${msg.content}${delta}`, isStreaming: true }
                    : msg
                )
              );
              break;
            }
            case 'tool_start': {
              setActiveTool(data?.toolName || null);
              break;
            }
            case 'tool_end': {
              setActiveTool(null);
              break;
            }
            case 'state_update': {
              if (data?.profileState && typeof data.profileState === 'object') {
                setProfileState(data.profileState);
              }
              break;
            }
            case 'done': {
              receivedTerminal = true;
              persistDirtyRef.current = true;
              const snapshot = data?.snapshot;
              doneSnapshot = snapshot || null;
              if (snapshot) {
                if (snapshot.sessionId) {
                  sessionIdRef.current = snapshot.sessionId;
                  setSessionId(snapshot.sessionId);
                }
                if (Array.isArray(snapshot.messages)) {
                  setMessages(normalizeMessages(snapshot.messages));
                } else {
                  finalizeStreamingPlaceholder(assistantMsgId);
                }
                if (snapshot.profileState && typeof snapshot.profileState === 'object') {
                  profileStateRef.current = snapshot.profileState;
                  setProfileState(snapshot.profileState);
                }
                setStatus(snapshot.status || 'idle');
              } else {
                finalizeStreamingPlaceholder(assistantMsgId);
                setStatus('idle');
              }
              setActiveTool(null);
              setIsStreaming(false);
              break;
            }
            case 'error': {
              receivedTerminal = true;
              persistDirtyRef.current = true;
              const errMsg = data?.message || '生成响应失败';
              setError(errMsg);
              setStatus('error');
              setActiveTool(null);
              setIsStreaming(false);
              finalizeStreamingPlaceholder(assistantMsgId);
              break;
            }
            default:
              break;
          }
        });

        if (!receivedTerminal && !controller.signal.aborted) {
          persistDirtyRef.current = true;
          finalizeStreamingPlaceholder(assistantMsgId);
          setActiveTool(null);
          setIsStreaming(false);
          setStatus('idle');
        }

        return doneSnapshot;
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') {
          finalizeStreamingPlaceholder(assistantMsgId);
          setActiveTool(null);
          setIsStreaming(false);
          return null;
        }
        setError(err?.message || '发送消息失败');
        setStatus('error');
        setActiveTool(null);
        setIsStreaming(false);
        finalizeStreamingPlaceholder(assistantMsgId);
        return null;
      } finally {
        activeControllersRef.current.delete(controller);
      }
    },
    [abortActiveRequests, finalizeStreamingPlaceholder, startSession]
  );

  const abort = useCallback(async () => {
    abortActiveRequests();

    setIsStreaming(false);
    setActiveTool(null);
    setStatus('aborted');
    setMessages((prev) =>
      prev.reduce((acc, msg) => {
        if (!msg.isStreaming) {
          acc.push(msg);
          return acc;
        }
        if (msg.content) {
          acc.push({ ...msg, isStreaming: false });
        }
        return acc;
      }, [])
    );

    const activeSessionId = sessionIdRef.current;
    if (!activeSessionId) {
      return { aborted: false };
    }

    try {
      const response = await fetchPi(
        `/api/pi/sessions/${encodeURIComponent(activeSessionId)}/abort`,
        { method: 'POST' }
      );
      if (!response.ok) {
        return { aborted: false };
      }
      return await response.json();
    } catch {
      return { aborted: false };
    }
  }, [abortActiveRequests]);

  const updateProfileState = useCallback((updaterOrPatch) => {
    const current = cloneProfileState(profileStateRef.current || initialProfileStateRef.current);
    const nextRaw =
      typeof updaterOrPatch === 'function'
        ? updaterOrPatch(current)
        : {
            ...current,
            ...(updaterOrPatch && typeof updaterOrPatch === 'object' ? updaterOrPatch : {}),
          };
    const nextState = cloneProfileState(nextRaw);
    profileStateRef.current = nextState;
    persistDirtyRef.current = true;
    setProfileState(nextState);

    const activeSessionId = sessionIdRef.current;
    if (activeSessionId && typeof globalThis.fetch === 'function') {
      void fetchPi(`/api/pi/sessions/${encodeURIComponent(activeSessionId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileState: nextState }),
      }).catch(() => {
        // 远端内存态同步失败不影响本地与云端状态持久化
      });
    }
    return nextState;
  }, []);

  const resetSession = useCallback(async ({ keepTriageItems = false } = {}) => {
    abortActiveRequests();

    const previousSessionId = sessionIdRef.current;
    const nextProfile = cloneProfileState(initialProfileStateRef.current);
    const keepItems = keepTriageItems && profileId === 'idea-triage';
    if (keepItems) {
      for (const field of ['candidateProjects', 'looseTodos', 'createdProjectKeys', 'scheduledTodoKeys']) {
        const value = profileStateRef.current?.[field];
        if (Array.isArray(value)) nextProfile[field] = value;
      }
    }
    sessionIdRef.current = null;
    messagesRef.current = [];
    lastPrompt.current = null;
    profileStateRef.current = nextProfile;
    persistDirtyRef.current = false;

    setSessionId(null);
    setMessages([]);
    setProfileState(nextProfile);
    setStatus('idle');
    setIsStreaming(false);
    setActiveTool(null);
    setError(null);
    if (conversationKeyRef.current) {
      const clearedAt = Math.max(Date.now(), lastSavedAtRef.current + 1);
      lastSavedAtRef.current = clearedAt;
      const payload = keepItems
        ? compactConversationSnapshot({ profileId, userId, messages: [], profileState: nextProfile, savedAt: clearedAt })
        : { cleared: true, clearedAt, savedAt: clearedAt, profileId, userId };
      if (keepItems) writeAiJson(conversationKeyRef.current, payload);
      else clearAiJson(conversationKeyRef.current);
      void saveCloudState(conversationKeyRef.current, payload, clearedAt);
    }

    if (previousSessionId) {
      try {
        await fetchPi(`/api/pi/sessions/${encodeURIComponent(previousSessionId)}`, {
          method: 'DELETE',
        });
      } catch {
        // 清理远端会话失败不影响前端重置状态
      }
    }
  }, [abortActiveRequests, profileId, userId]);

  return {
    sessionId,
    messages,
    profileState,
    status,
    isStreaming,
    activeTool,
    error,
    failedPrompt: error && lastPrompt.current?.message,
    retryPrompt: error && lastPrompt.current ? () => {
      if (isStreaming || startPromiseRef.current) return;
      const { message, context, priorMessages } = lastPrompt.current;
      // Resolve the new model configuration, omitting the unsuccessful turn.
      sessionIdRef.current = null;
      setSessionId(null);
      setMessages(normalizeMessages(priorMessages));
      return sendMessage(message, context, { retryHistory: priorMessages });
    } : null,
    startSession,
    sendMessage,
    updateProfileState,
    abort,
    resetSession,
  };
}

export default usePiAgent;
