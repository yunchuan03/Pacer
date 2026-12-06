import { apiRequest, expectApiSuccess } from './http';

export const PERSONA_TEXT_FIELDS = [
  'identity_and_skills',
  'execution_style',
  'rhythm_and_energy',
  'custom_notes',
];

export const PERSONA_LIST_FIELDS = ['long_term_constraints', 'decision_preferences'];

export const EMPTY_USER_PERSONA = {
  identity_and_skills: '',
  execution_style: '',
  rhythm_and_energy: '',
  long_term_constraints: [],
  decision_preferences: [],
  custom_notes: '',
  memory_enabled: true,
  memory_entries: [],
};

const toStringList = (value) => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean);
};

const toText = (value) => (typeof value === 'string' ? value : value == null ? '' : String(value));

const normalizeMemoryEntry = (entry = {}) => ({
  id: entry?.id ?? null,
  fact: toText(entry?.fact).trim(),
  source: toText(entry?.source).trim(),
  updated_at: entry?.updated_at || entry?.created_at || null,
});

/**
 * 将后端返回的画像数据规整为固定结构，屏蔽空值与缺字段，
 * 供 Hook 与设置面板安全消费。
 */
export const normalizeUserPersona = (data = {}) => {
  const source = data && typeof data === 'object' ? data : {};
  return {
    identity_and_skills: toText(source.identity_and_skills),
    execution_style: toText(source.execution_style),
    rhythm_and_energy: toText(source.rhythm_and_energy),
    long_term_constraints: toStringList(source.long_term_constraints),
    decision_preferences: toStringList(source.decision_preferences),
    custom_notes: toText(source.custom_notes),
    memory_enabled: source.memory_enabled !== false,
    memory_entries: Array.isArray(source.memory_entries)
      ? source.memory_entries.map(normalizeMemoryEntry).filter((entry) => entry.fact)
      : [],
  };
};

/**
 * 构建 PUT /user-persona 的请求体：只包含契约内的可编辑字段，
 * 未提供的字段不提交，交由后端保持原值。
 */
export const buildUserPersonaPayload = (patch = {}) => {
  const payload = {};
  PERSONA_TEXT_FIELDS.forEach((field) => {
    if (patch[field] !== undefined) {
      payload[field] = toText(patch[field]).trim();
    }
  });
  PERSONA_LIST_FIELDS.forEach((field) => {
    if (patch[field] !== undefined) {
      payload[field] = toStringList(patch[field]);
    }
  });
  if (patch.memory_enabled !== undefined) {
    payload.memory_enabled = Boolean(patch.memory_enabled);
  }
  if (patch.memory_entries !== undefined) {
    payload.memory_entries = Array.isArray(patch.memory_entries)
      ? patch.memory_entries.map(normalizeMemoryEntry).filter((entry) => entry.fact)
      : [];
  }
  return payload;
};

export const getUserPersona = async () =>
  normalizeUserPersona(
    await expectApiSuccess(
      apiRequest('/user-persona', { method: 'GET' }),
      '加载 AI 长期画像失败'
    )
  );

export const updateUserPersona = async (payload = {}) =>
  normalizeUserPersona(
    await expectApiSuccess(
      apiRequest('/user-persona', {
        method: 'PUT',
        body: JSON.stringify(buildUserPersonaPayload(payload)),
      }),
      '保存 AI 长期画像失败'
    )
  );

export const clearUserPersona = async () =>
  expectApiSuccess(
    apiRequest('/user-persona', { method: 'DELETE' }),
    '清空 AI 长期画像失败'
  );

const userPersonaService = {
  getUserPersona,
  updateUserPersona,
  clearUserPersona,
};

export default userPersonaService;