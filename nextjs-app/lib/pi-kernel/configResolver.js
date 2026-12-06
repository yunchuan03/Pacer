const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';

export function getBackendBaseUrl() {
  const raw =
    process.env.BACKEND_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://127.0.0.1:8000';
  return String(raw).trim().replace(/\/+$/, '');
}

export function normalizeBaseUrl(rawBaseUrl, provider = 'openai') {
  const defaultUrl =
    provider === 'anthropic' ? DEFAULT_ANTHROPIC_BASE_URL : DEFAULT_OPENAI_BASE_URL;

  if (typeof rawBaseUrl !== 'string' || !rawBaseUrl.trim()) {
    return defaultUrl;
  }

  let normalized = rawBaseUrl.trim().replace(/\/+$/, '');
  normalized = normalized.replace(/\/chat\/completions\/?$/i, '');
  normalized = normalized.replace(/\/+$/, '');

  return normalized || defaultUrl;
}

export function resolveApiType(provider = 'openai') {
  return provider === 'anthropic' ? 'anthropic-messages' : 'openai-completions';
}

function buildCompatConfig(api, baseUrl) {
  if (api !== 'openai-completions') {
    return undefined;
  }

  // Official OpenAI endpoint uses pi-ai auto-detected settings; custom proxies use conservative defaults.
  if (baseUrl.includes('api.openai.com')) {
    return undefined;
  }

  return {
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: false,
    maxTokensField: 'max_tokens',
    supportsStrictMode: false,
  };
}

export function buildPiModelFromConfig(config) {
  const provider = (config?.provider || 'openai').toLowerCase();
  const api = resolveApiType(provider);
  const baseUrl = normalizeBaseUrl(config?.api_base_url, provider);
  const modelId = String(config?.model_name || '').trim();
  const maxTokens =
    Number.isFinite(Number(config?.max_tokens)) && Number(config.max_tokens) > 0
      ? Number(config.max_tokens)
      : 4000;

  const model = {
    id: modelId,
    name: modelId,
    api,
    provider,
    baseUrl,
    reasoning: false,
    input: ['text'],
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow: 128000,
    maxTokens,
  };

  const compat = buildCompatConfig(api, baseUrl);
  if (compat) {
    model.compat = compat;
  }

  return model;
}

export async function resolveActiveModelConfig(userId = 1, options = {}) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('服务端缺少可用的 fetch 实现，无法获取 AI 配置');
  }

  const normalizedUserId = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : 1;
  const endpoint = `${getBackendBaseUrl()}/ai-config/user/${normalizedUserId}/active`;
  const headers = { 'Content-Type': 'application/json' };
  const serverPasscode = String(process.env.AITASK_ACCESS_PASSCODE || '').trim();
  if (serverPasscode) {
    headers['X-Access-Passcode'] = serverPasscode;
  }

  const response = await fetchFn(endpoint, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error('未找到激活的 AI 配置，请先在设置中配置并启用模型');
    }
    throw new Error(`获取激活 AI 配置失败 (HTTP ${response.status})`);
  }

  const config = await response.json();
  if (!config || !config.model_name || !config.api_key) {
    throw new Error('激活的 AI 配置缺少模型名称或 API 密钥');
  }

  const model = buildPiModelFromConfig(config);

  return {
    model,
    apiKey: String(config.api_key),
    temperature:
      typeof config.temperature === 'number' && Number.isFinite(config.temperature)
        ? config.temperature
        : undefined,
    maxTokens: model.maxTokens,
    timeoutMs:
      typeof config.timeout === 'number' && config.timeout > 0 ? config.timeout * 1000 : undefined,
    provider: model.provider,
  };
}
