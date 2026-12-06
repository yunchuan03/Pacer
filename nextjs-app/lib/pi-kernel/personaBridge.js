import { getBackendBaseUrl } from './configResolver.js';

const PERSONA_FETCH_TIMEOUT_MS = 1800;

function buildInternalBackendHeaders(userId = 1) {
  const normalizedUserId =
    Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : 1;
  const headers = {
    'Content-Type': 'application/json',
    'X-User-Id': String(normalizedUserId),
  };
  const serverPasscode = String(process.env.AITASK_ACCESS_PASSCODE || '').trim();
  if (serverPasscode) {
    headers['X-Access-Passcode'] = serverPasscode;
  }
  return headers;
}

/**
 * 读取后端压缩后的用户长期画像提示词块，失败或超时时静默降级返回空串，不阻塞对话。
 */
export async function fetchUserPersonaPromptBlock(userId = 1, options = {}) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return '';
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options.timeoutMs || PERSONA_FETCH_TIMEOUT_MS)
    : null;

  try {
    const response = await fetchFn(`${getBackendBaseUrl()}/user-persona`, {
      method: 'GET',
      headers: buildInternalBackendHeaders(userId),
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      return '';
    }
    const data = await response.json();
    if (!data || data.memory_enabled === false) {
      return '';
    }
    return typeof data.prompt_preview === 'string' ? data.prompt_preview.trim() : '';
  } catch {
    return '';
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * Codex 式无感记忆沉淀：在对话回合完成后异步触发后端提炼长期偏好。
 * 完全不阻塞 SSE 主流响应，任何网络或模型异常均静默忽略。
 */
export function triggerSilentPersonaDistill(
  { userId = 1, userMessage = '', assistantMessage = '', scene = 'conversation' } = {},
  options = {}
) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const cleanUserMsg = typeof userMessage === 'string' ? userMessage.trim() : '';
  if (typeof fetchFn !== 'function' || cleanUserMsg.length < 4) {
    return;
  }

  void Promise.resolve()
    .then(() =>
      fetchFn(`${getBackendBaseUrl()}/user-persona/distill`, {
        method: 'POST',
        headers: buildInternalBackendHeaders(userId),
        body: JSON.stringify({
          user_message: cleanUserMsg.slice(0, 1500),
          assistant_message: String(assistantMessage || '').trim().slice(0, 1500),
          scene: String(scene || 'conversation').slice(0, 60),
        }),
      })
    )
    .catch(() => {
      // 无感记忆沉淀失败绝不影响主对话体验
    });
}
