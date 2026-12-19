/**
 * AI 输入框与对话的本地暂存工具。
 *
 * 目标：
 * 1. 所有与 AI 交流的输入框在未发送前都能恢复上次内容（刷新、切 Tab、关页面都不丢）。
 * 2. 灵感梳理（idea-triage）的对话、候选项目与零散待办必须长期保留，只能由用户手动清空；
 *    单个项目的立项表单与需求澄清对话（plan-clarifier）在项目创建成功后自动清理。
 *
 * 约定：所有 key 统一以 `aitask:ai:` 前缀，便于排查与整体清理。
 */

import { batchDeleteCloudStates } from '@/services/syncService';

const STORAGE_PREFIX = 'aitask:ai:';
const MAX_TEXT_CHARS = 20000;
const MAX_STORED_CONVERSATION_MESSAGES = 80;
const MAX_STORED_MESSAGE_CHARS = 12000;

/** 单个项目创建成功、立项表单与需求澄清对话完成时广播的事件名 */
export const AI_CONVERSATIONS_CLEARED_EVENT = 'aitask:ai-conversations-cleared';

/** 灵感梳理候选项目通过右侧计划预览创建成功时广播的事件名 */
export const AI_CANDIDATE_PROJECT_CREATED_EVENT = 'aitask:ai-candidate-project-created';

const getUserScope = (userId) => {
  const normalized = Number(userId);
  if (Number.isFinite(normalized) && normalized > 0) {
    return `u${normalized}`;
  }
  return 'u1';
};

const buildKey = (parts) =>
  `${STORAGE_PREFIX}${(Array.isArray(parts) ? parts : [parts])
    .filter((part) => part !== null && part !== undefined && `${part}`.trim() !== '')
    .join(':')}`;

export const aiDraftKeys = {
  inspirationCaptureDraft: (userId) => buildKey(['draft', 'inspiration-capture', getUserScope(userId)]),
  /** 灵感梳理输入框草稿 */
  ideaTriageDraft: (userId) => buildKey(['draft', 'idea-triage', getUserScope(userId)]),
  /** 需求澄清对话输入框草稿 */
  planClarifierDraft: (userId) => buildKey(['draft', 'plan-clarifier', getUserScope(userId)]),
  /** 计划预览的「规划反馈」输入框草稿 */
  planFeedbackDraft: (userId) => buildKey(['draft', 'plan-feedback', getUserScope(userId)]),
  /** AI 辅助弹窗（AI 帮我想）的补充要求草稿，按场景隔离 */
  aiAssistDraft: (scene) => buildKey(['draft', 'ai-assist', scene || 'default']),
  /** Pi 会话快照（消息 + 画像状态），用于恢复未完成对话 */
  conversation: (profileId, userId) =>
    buildKey(['conversation', profileId || 'default', getUserScope(userId)]),
  /** 创建页中间那块「目标 / 日期 / 投入时间 / 优先级 / 类型」表单 */
  createPlanForm: (userId) => buildKey(['form', 'create-plan', getUserScope(userId)]),
  planPreview: (userId) => buildKey(['form', 'plan-preview', getUserScope(userId)]),
  /** 灵感梳理里已切到表单微调的候选项目草稿 */
  pendingProjectDraft: (userId) => buildKey(['form', 'pending-draft', getUserScope(userId)]),
};

const getStorage = () => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    // 隐私模式 / 禁用 storage 时静默降级为不持久化
    return null;
  }
};

export const readAiText = (key) => {
  if (!key) {
    return null;
  }
  const storage = getStorage();
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(key);
    return typeof raw === 'string' && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
};

export const writeAiText = (key, text) => {
  if (!key) {
    return;
  }
  const storage = getStorage();
  if (!storage) {
    return;
  }
  const normalized = typeof text === 'string' ? text : '';
  try {
    if (!normalized.trim()) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, normalized.slice(0, MAX_TEXT_CHARS));
  } catch {
    // 超出配额等异常不影响主流程
  }
};

export const clearAiText = (key) => {
  if (!key) {
    return false;
  }
  const storage = getStorage();
  if (!storage) {
    return false;
  }
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
};

export const readAiJson = (key) => {
  const raw = readAiText(key);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

export const writeAiJson = (key, value) => {
  if (!key) {
    return;
  }
  const storage = getStorage();
  if (!storage) {
    return;
  }
  // 传 null / undefined 视为清空，避免写回 "null" 后又被恢复成奇怪状态
  if (value === null || value === undefined) {
    try {
      storage.removeItem(key);
    } catch {
      // 忽略
    }
    return;
  }
  if (typeof value !== 'object') {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // 超出配额等异常不影响主流程
  }
};

export const clearAiJson = (key) => clearAiText(key);

/**
 * 裁剪并规范化待持久化的会话快照，避免超长对话无限膨胀拖慢首屏恢复与云端同步。
 */
export const compactConversationSnapshot = (snapshot) => {
  if (!snapshot || typeof snapshot !== 'object') {
    return null;
  }
  const rawMessages = Array.isArray(snapshot.messages) ? snapshot.messages : [];
  const trimmedMessages = rawMessages
    .filter(
      (msg) =>
        msg && !msg.isStreaming && typeof msg.content === 'string' && msg.content.trim().length > 0
    )
    .slice(-MAX_STORED_CONVERSATION_MESSAGES)
    .map((msg, index) => ({
      id: msg.id || `msg-${index}`,
      role: msg.role || 'assistant',
      content:
        msg.content.length > MAX_STORED_MESSAGE_CHARS
          ? `${msg.content.slice(0, MAX_STORED_MESSAGE_CHARS - 1)}…`
          : msg.content,
      ...(msg.createdAt !== undefined ? { createdAt: msg.createdAt } : {}),
    }));

  return {
    sessionId: snapshot.sessionId || null,
    profileId: snapshot.profileId || null,
    userId: snapshot.userId ?? 1,
    messages: trimmedMessages,
    profileState:
      snapshot.profileState && typeof snapshot.profileState === 'object'
        ? snapshot.profileState
        : {},
    savedAt: Number(snapshot.savedAt) || Date.now(),
  };
};

/**
 * 单个项目创建成功后，仅清理单项目立项表单与「需求澄清」对话暂存。
 * 注意：绝不自动清理「灵感梳理（idea-triage）」的对话记录、候选项目列表、零散待办与草稿；
 * 灵感助手的历史必须由用户显式手动清空。
 */
export const clearCompletedAiConversations = (userId) => {
  const keysToClear = [
    aiDraftKeys.conversation('plan-clarifier', userId),
    aiDraftKeys.pendingProjectDraft(userId),
    aiDraftKeys.createPlanForm(userId),
    aiDraftKeys.planClarifierDraft(userId),
    aiDraftKeys.planFeedbackDraft(userId),
  ];

  keysToClear.forEach((key) => clearAiText(key));
  void batchDeleteCloudStates(keysToClear);

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(AI_CONVERSATIONS_CLEARED_EVENT, {
          detail: { userId, clearedKeys: keysToClear },
        })
      );
    } catch {
      // 忽略环境不支持 CustomEvent 的情况
    }
  }
};

/**
 * 通知灵感梳理工作区：某个候选项目已通过计划预览创建入库，仅标记该项状态，不清空对话。
 */
export const notifyCandidateProjectCreated = ({ userId, candidateKey, projectId, projectName }) => {
  if (!candidateKey || typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
    return;
  }
  try {
    window.dispatchEvent(
      new CustomEvent(AI_CANDIDATE_PROJECT_CREATED_EVENT, {
        detail: { userId, candidateKey, projectId, projectName },
      })
    );
  } catch {
    // 忽略环境不支持 CustomEvent 的情况
  }
};
