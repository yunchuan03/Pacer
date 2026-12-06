import { randomUUID } from 'node:crypto';
import { Agent } from '@mariozechner/pi-agent-core';
import { streamSimple } from '@mariozechner/pi-ai';
import { resolveActiveModelConfig } from './configResolver.js';
import { createInspirationSkill } from './skills/inspirationSkill.js';
import { createSkillRuntime } from './skills/skillRegistry.js';
import {
  fetchUserPersonaPromptBlock,
  triggerSilentPersonaDistill,
} from './personaBridge.js';
import { getProfile, registerProfile } from './profileRegistry.js';
import { planClarifierProfile } from './profiles/planClarifierProfile.js';
import { desktopPetProfile } from './profiles/desktopPetProfile.js';
import { ideaTriageProfile } from './profiles/ideaTriageProfile.js';

const FALLBACK_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const envSessionTtl = Number(process.env.PI_SESSION_TTL_MS);
const DEFAULT_SESSION_TTL_MS =
  Number.isFinite(envSessionTtl) && envSessionTtl > 0 ? envSessionTtl : FALLBACK_SESSION_TTL_MS;
const MAX_RESTORED_MESSAGES = 50;

export class PiKernelError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.name = 'PiKernelError';
    this.statusCode = statusCode;
  }
}

const ensureBuiltInProfiles = () => {
  if (!getProfile(planClarifierProfile.id)) {
    registerProfile(planClarifierProfile);
  }
  if (!getProfile(desktopPetProfile.id)) {
    registerProfile(desktopPetProfile);
  }
  if (!getProfile(ideaTriageProfile.id)) {
    registerProfile(ideaTriageProfile);
  }
};

const getSessionStore = () => {
  if (!globalThis.__piKernelSessions) {
    globalThis.__piKernelSessions = new Map();
  }
  return globalThis.__piKernelSessions;
};

const cloneValue = (value) => {
  if (value === undefined || value === null) {
    return value;
  }
  return JSON.parse(JSON.stringify(value));
};

const extractTextFromContent = (content) => {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
};

const ZERO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
  },
};

export function buildInitialAgentMessages(initialMessages = []) {
  if (!Array.isArray(initialMessages) || initialMessages.length === 0) {
    return [];
  }

  const seeded = [];
  const baseTs = Date.now() - initialMessages.length * 1000;

  for (let index = 0; index < initialMessages.length; index += 1) {
    const raw = initialMessages[index];
    if (!raw || (raw.role !== 'user' && raw.role !== 'assistant')) {
      continue;
    }

    const text = extractTextFromContent(raw.content).trim();
    if (!text) {
      continue;
    }

    const parsedTs = Number(raw.timestamp ?? raw.createdAt);
    const timestamp = Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : baseTs + index * 1000;

    if (raw.role === 'user') {
      seeded.push({
        role: 'user',
        content: [{ type: 'text', text }],
        timestamp,
      });
    } else {
      seeded.push({
        role: 'assistant',
        content: [{ type: 'text', text }],
        api: 'openai-completions',
        provider: 'restored',
        model: 'restored',
        usage: ZERO_USAGE,
        stopReason: 'stop',
        timestamp,
      });
    }
  }

  return seeded.slice(-MAX_RESTORED_MESSAGES);
}

const serializeSnapshotMessages = (agentMessages = []) => {
  const result = [];
  for (let index = 0; index < agentMessages.length; index += 1) {
    const msg = agentMessages[index];
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) {
      continue;
    }

    const content = extractTextFromContent(msg.content);
    const toolCalls = Array.isArray(msg.content)
      ? msg.content
          .filter((block) => block && block.type === 'toolCall')
          .map((block) => ({
            id: block.id,
            name: block.name,
          }))
      : [];

    // 仅包含工具调用、无任何文本输出的中间 assistant 步骤不进入前端展示快照，避免出现空气泡
    if (!content.trim()) {
      continue;
    }

    result.push({
      id: msg.id || `msg_${index + 1}`,
      role: msg.role,
      content,
      timestamp: msg.timestamp || Date.now(),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    });
  }
  return result;
};

const buildSessionSnapshot = (session) => ({
  sessionId: session.sessionId,
  profileId: session.profileId,
  userId: session.userId,
  status: session.status,
  messages: serializeSnapshotMessages(session.agent.state.messages),
  profileState: cloneValue(session.profileState),
  activeSkills: session.skillRuntime ? session.skillRuntime.getActiveSkillIds() : [],
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
});

const sanitizeErrorMessage = (error, apiKeyToScrub) => {
  const raw = error instanceof Error ? error.message : String(error || '未知错误');
  if (apiKeyToScrub && typeof apiKeyToScrub === 'string' && apiKeyToScrub.length > 0) {
    return raw.split(apiKeyToScrub).join('[REDACTED]');
  }
  return raw;
};

export function cleanupExpiredSessions(ttlMs = DEFAULT_SESSION_TTL_MS, now = Date.now()) {
  const store = getSessionStore();
  let removed = 0;
  for (const [sessionId, session] of store.entries()) {
    if (session.status === 'streaming' || session.agent?.state?.isStreaming) {
      continue;
    }
    if (now - session.updatedAtMs > ttlMs) {
      store.delete(sessionId);
      removed += 1;
    }
  }
  return removed;
}

export async function createPiSession({
  profileId,
  userId = 1,
  context = {},
  initialMessages = [],
  initialProfileState = null,
  resolveModelConfig = resolveActiveModelConfig,
  fetchPersonaPromptBlock = undefined,
  distillPersona = undefined,
  streamFn,
} = {}) {
  ensureBuiltInProfiles();
  cleanupExpiredSessions();

  if (!profileId || typeof profileId !== 'string') {
    throw new PiKernelError('缺少有效的 profileId', 400);
  }

  const profile = getProfile(profileId);
  if (!profile) {
    throw new PiKernelError(`未找到指定的 Profile: ${profileId}`, 404);
  }

  const normalizedUserId =
    Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : 1;
  const sessionId = randomUUID();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  let activeApiKey = null;
  let activeTurnEmitter = null;
  let stateUpdatedInTurn = false;

  const baseProfileState = cloneValue(profile.createInitialState(context)) || {};
  const mergedProfileState =
    initialProfileState &&
    typeof initialProfileState === 'object' &&
    !Array.isArray(initialProfileState)
      ? { ...baseProfileState, ...cloneValue(initialProfileState) }
      : baseProfileState;

  const seededMessages = buildInitialAgentMessages(initialMessages);

  const session = {
    sessionId,
    profileId: profile.id,
    userId: normalizedUserId,
    profile,
    context: cloneValue(context) || {},
    profileState: mergedProfileState,
    status: 'idle',
    createdAt: nowIso,
    updatedAt: nowIso,
    updatedAtMs: nowMs,
    msgSeq: seededMessages.length,
    abortedDuringTurn: false,
    resolveModelConfig,
    fetchPersonaPromptBlock:
      typeof fetchPersonaPromptBlock === 'function'
        ? fetchPersonaPromptBlock
        : resolveModelConfig === resolveActiveModelConfig
          ? fetchUserPersonaPromptBlock
          : null,
    distillPersona:
      typeof distillPersona === 'function'
        ? distillPersona
        : resolveModelConfig === resolveActiveModelConfig
          ? triggerSilentPersonaDistill
          : null,
    setRuntimeApiKey(nextKey) {
      activeApiKey = nextKey || null;
    },
    getRuntimeApiKey() {
      return activeApiKey;
    },
    setTurnEmitter(emitter) {
      activeTurnEmitter = emitter;
      stateUpdatedInTurn = false;
    },
    wasStateUpdatedInTurn() {
      return stateUpdatedInTurn;
    },
    agent: null,
  };

  const updateState = (updaterOrPatch) => {
    const nextState =
      typeof updaterOrPatch === 'function'
        ? updaterOrPatch(cloneValue(session.profileState))
        : { ...session.profileState, ...updaterOrPatch };
    session.profileState = cloneValue(nextState);
    const ts = Date.now();
    session.updatedAtMs = ts;
    session.updatedAt = new Date(ts).toISOString();
    stateUpdatedInTurn = true;
    if (activeTurnEmitter) {
      activeTurnEmitter({
        type: 'state_update',
        profileState: cloneValue(session.profileState),
      });
    }
    return cloneValue(session.profileState);
  };

  const baseTools =
    typeof profile.buildTools === 'function'
      ? profile.buildTools({
          userId: session.userId,
          getState: () => cloneValue(session.profileState),
          updateState,
          getContext: () => cloneValue(session.context),
        })
      : [];

  const profileSkills =
    typeof profile.buildSkills === 'function'
      ? profile.buildSkills({
          userId: session.userId,
          getState: () => cloneValue(session.profileState),
          updateState,
          getContext: () => cloneValue(session.context),
        })
      : [];

  const skillRuntime = createSkillRuntime([
    ...profileSkills,
    createInspirationSkill({ userId: session.userId }),
  ]);

  const composeSystemPrompt = (personaBlock = '') => {
    const sections = [
      profile.buildSystemPrompt(session.context, session.profileState),
      skillRuntime.buildCatalogPrompt(),
      personaBlock,
    ].filter((section) => typeof section === 'string' && section.trim());
    return sections.join('\n\n');
  };

  const baseStreamFn =
    streamFn ||
    ((model, llmContext, options) =>
      streamSimple(model, llmContext, {
        ...options,
        ...(session.runtimeTemperature !== undefined
          ? { temperature: session.runtimeTemperature }
          : {}),
      }));

  const agent = new Agent({
    sessionId,
    streamFn: (model, llmContext, options) =>
      baseStreamFn(
        model,
        {
          ...llmContext,
          tools: skillRuntime.getVisibleTools(baseTools),
        },
        options
      ),
    beforeToolCall: async ({ toolCall }) => {
      if (!skillRuntime.isToolVisible(baseTools, toolCall.name)) {
        const ownerSkill = skillRuntime.findSkillByToolName(toolCall.name);
        if (ownerSkill) {
          return {
            block: true,
            reason: `工具 ${toolCall.name} 属于技能「${ownerSkill.name}」（${ownerSkill.id}），请先调用 load_skill({ skill: "${ownerSkill.id}" }) 加载该技能后再使用。`,
          };
        }
      }
      return undefined;
    },
    getApiKey: () => activeApiKey || undefined,
    initialState: {
      systemPrompt: composeSystemPrompt(),
      thinkingLevel: 'off',
      tools: skillRuntime.getAllRegisteredTools(baseTools),
      ...(seededMessages.length > 0 ? { messages: seededMessages } : {}),
    },
  });

  session.agent = agent;
  session.updateState = updateState;
  session.skillRuntime = skillRuntime;
  session.composeSystemPrompt = composeSystemPrompt;

  getSessionStore().set(sessionId, session);
  return buildSessionSnapshot(session);
}

export function getPiSessionSnapshot(sessionId) {
  ensureBuiltInProfiles();
  cleanupExpiredSessions();

  if (!sessionId || typeof sessionId !== 'string') {
    return null;
  }

  const session = getSessionStore().get(sessionId);
  return session ? buildSessionSnapshot(session) : null;
}

export function updatePiSessionProfileState(sessionId, profileStatePatch) {
  ensureBuiltInProfiles();
  cleanupExpiredSessions();

  if (!sessionId || typeof sessionId !== 'string') {
    return null;
  }
  if (!profileStatePatch || typeof profileStatePatch !== 'object' || Array.isArray(profileStatePatch)) {
    throw new PiKernelError('profileState 必须为 JSON 对象', 400);
  }

  const session = getSessionStore().get(sessionId);
  if (!session) {
    return null;
  }

  session.profileState = cloneValue({
    ...(session.profileState || {}),
    ...profileStatePatch,
  });
  const ts = Date.now();
  session.updatedAtMs = ts;
  session.updatedAt = new Date(ts).toISOString();
  return buildSessionSnapshot(session);
}

export function deletePiSession(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') {
    return false;
  }
  const store = getSessionStore();
  const session = store.get(sessionId);
  if (!session) {
    return false;
  }
  if (session.agent?.state?.isStreaming) {
    session.abortedDuringTurn = true;
    session.agent.abort();
  }
  session.setRuntimeApiKey(null);
  return store.delete(sessionId);
}

export function abortPiSession(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') {
    return false;
  }
  const session = getSessionStore().get(sessionId);
  if (!session || !session.agent?.state?.isStreaming) {
    return false;
  }
  session.abortedDuringTurn = true;
  session.status = 'aborted';
  session.agent.abort();
  const ts = Date.now();
  session.updatedAtMs = ts;
  session.updatedAt = new Date(ts).toISOString();
  return true;
}

export async function runPiSessionTurn({
  sessionId,
  message,
  context = {},
  mode = 'prompt',
  onEvent,
} = {}) {
  ensureBuiltInProfiles();
  cleanupExpiredSessions();

  const session = getSessionStore().get(sessionId);
  if (!session) {
    throw new PiKernelError(`会话不存在或已过期: ${sessionId}`, 404);
  }

  const userText = typeof message === 'string' ? message.trim() : '';
  if (!userText) {
    throw new PiKernelError('消息内容不能为空', 400);
  }

  const emit = (payload) => {
    if (typeof onEvent === 'function') {
      try {
        onEvent(payload);
      } catch {
        // Ignore downstream listener errors to keep agent loop settlement safe.
      }
    }
  };

  if (context && typeof context === 'object') {
    session.context = { ...session.context, ...cloneValue(context) };
  }

  const isCurrentlyStreaming = Boolean(session.agent.state.isStreaming);
  if (isCurrentlyStreaming && mode !== 'steer') {
    throw new PiKernelError('当前会话正在生成回复，请等待完成或先中止当前回复', 409);
  }

  if (mode === 'steer' && isCurrentlyStreaming) {
    session.agent.steer({
      role: 'user',
      content: [{ type: 'text', text: userText }],
      timestamp: Date.now(),
    });
    await session.agent.waitForIdle();
    return buildSessionSnapshot(session);
  }

  session.abortedDuringTurn = false;
  session.status = 'streaming';
  const startTs = Date.now();
  session.updatedAtMs = startTs;
  session.updatedAt = new Date(startTs).toISOString();

  emit({
    type: 'session',
    sessionId: session.sessionId,
    profileId: session.profileId,
  });

  let currentAssistantMessageId = null;
  let accumulatedAssistantText = '';
  let lastAssistantMessage = null;
  const executedToolNames = [];

  session.setTurnEmitter(emit);

  const unsubscribe = session.agent.subscribe((event) => {
    switch (event.type) {
      case 'message_start':
        if (event.message?.role === 'assistant') {
          session.msgSeq += 1;
          currentAssistantMessageId = `msg_${session.msgSeq}`;
          accumulatedAssistantText = '';
        }
        break;
      case 'message_update':
        if (event.assistantMessageEvent?.type === 'text_delta') {
          const delta = event.assistantMessageEvent.delta || '';
          accumulatedAssistantText += delta;
          emit({
            type: 'text_delta',
            delta,
            messageId: currentAssistantMessageId || `msg_${session.msgSeq + 1}`,
          });
        }
        break;
      case 'message_end':
        if (event.message?.role === 'assistant') {
          lastAssistantMessage = event.message;
          const finalText = extractTextFromContent(event.message.content);
          if (finalText) {
            accumulatedAssistantText = finalText;
          }
        }
        break;
      case 'tool_execution_start':
        executedToolNames.push(event.toolName);
        emit({
          type: 'tool_start',
          toolName: event.toolName,
        });
        break;
      case 'tool_execution_end':
        emit({
          type: 'tool_end',
          toolName: event.toolName,
          isError: Boolean(event.isError),
        });
        break;
      default:
        break;
    }
  });

  try {
    const resolvedConfig = await session.resolveModelConfig(session.userId);
    session.setRuntimeApiKey(resolvedConfig.apiKey);
    session.runtimeTemperature = resolvedConfig.temperature;
    session.agent.state.model = resolvedConfig.model;
    const personaBlock =
      typeof session.fetchPersonaPromptBlock === 'function'
        ? await session.fetchPersonaPromptBlock(session.userId)
        : '';
    session.agent.state.systemPrompt = session.composeSystemPrompt(personaBlock);

    await session.agent.prompt(userText);

    const stopReason = lastAssistantMessage?.stopReason;
    const agentError = session.agent.state.errorMessage || lastAssistantMessage?.errorMessage;

    if (session.abortedDuringTurn || stopReason === 'aborted') {
      session.status = 'aborted';
      const ts = Date.now();
      session.updatedAtMs = ts;
      session.updatedAt = new Date(ts).toISOString();
      const snapshot = buildSessionSnapshot(session);
      emit({ type: 'done', snapshot });
      return snapshot;
    }

    if (stopReason === 'error' || agentError) {
      session.status = 'error';
      const ts = Date.now();
      session.updatedAtMs = ts;
      session.updatedAt = new Date(ts).toISOString();
      const safeError = sanitizeErrorMessage(agentError || '模型响应失败', session.getRuntimeApiKey());
      emit({ type: 'error', message: safeError });
      return buildSessionSnapshot(session);
    }

    if (typeof session.profile.onTurnComplete === 'function') {
      await session.profile.onTurnComplete({
        assistantText: accumulatedAssistantText,
        userText,
        toolCallsExecuted: executedToolNames,
        getState: () => cloneValue(session.profileState),
        updateState: session.updateState,
      });
    }

    session.status = 'idle';
    const doneTs = Date.now();
    session.updatedAtMs = doneTs;
    session.updatedAt = new Date(doneTs).toISOString();
    const snapshot = buildSessionSnapshot(session);
    emit({ type: 'done', snapshot });

    // Codex 式无感记忆沉淀：回合结束后后台静默提炼长期偏好，不阻塞响应流
    if (typeof session.distillPersona === 'function') {
      session.distillPersona({
        userId: session.userId,
        userMessage: userText,
        assistantMessage: accumulatedAssistantText,
        scene: session.profileId,
      });
    }

    return snapshot;
  } catch (error) {
    session.status = session.abortedDuringTurn ? 'aborted' : 'error';
    const errTs = Date.now();
    session.updatedAtMs = errTs;
    session.updatedAt = new Date(errTs).toISOString();
    if (session.abortedDuringTurn) {
      const snapshot = buildSessionSnapshot(session);
      emit({ type: 'done', snapshot });
      return snapshot;
    }
    const safeMessage = sanitizeErrorMessage(error, session.getRuntimeApiKey());
    emit({ type: 'error', message: safeMessage });
    return buildSessionSnapshot(session);
  } finally {
    unsubscribe();
    session.setTurnEmitter(null);
  }
}
