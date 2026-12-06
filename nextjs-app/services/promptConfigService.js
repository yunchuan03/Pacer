import { apiRequest } from '@/services/http';

export const PROMPT_SCENES = [
  { key: 'plan_generate', label: '计划生成' },
  { key: 'plan_revise', label: '计划修订' },
];

const DEFAULT_USER_ID = 1;

export const DEFAULT_PROMPT_CONFIGS = PROMPT_SCENES.reduce((accumulator, scene) => {
  accumulator[scene.key] = {
    id: null,
    scene: scene.key,
    label: scene.label,
    name: '',
    description: '',
    personality_prompt: '',
    preference_prompt: '',
    is_active: false,
    is_default: true,
  };
  return accumulator;
}, {});

const normalizeConfig = (scene, value = {}) => ({
  ...DEFAULT_PROMPT_CONFIGS[scene],
  ...value,
  scene,
  label: value?.label || DEFAULT_PROMPT_CONFIGS[scene].label,
  name: value?.name || DEFAULT_PROMPT_CONFIGS[scene].name,
  description: value?.description || '',
  personality_prompt: value?.personality_prompt || '',
  preference_prompt: value?.preference_prompt || '',
  is_active: Boolean(value?.is_active),
  is_default: Boolean(value?.is_default),
});

const mapSceneDefaults = (scenes = []) => {
  const mapped = {};
  scenes.forEach((scene) => {
    mapped[scene.scene] = normalizeConfig(scene.scene, {
      id: null,
      label: scene.label,
      name: scene.name,
      description: scene.description || '',
      personality_prompt: scene.default_personality_prompt || '',
      preference_prompt: scene.default_preference_prompt || '',
      is_active: false,
      is_default: true,
    });
  });
  return { ...DEFAULT_PROMPT_CONFIGS, ...mapped };
};

const mapActiveConfigs = (defaults, configs = []) => {
  const nextConfigs = { ...defaults };
  configs.forEach((config) => {
    if (!(config.scene in nextConfigs)) {
      return;
    }
    nextConfigs[config.scene] = normalizeConfig(config.scene, {
      ...config,
      label: nextConfigs[config.scene].label,
      description: config.description || nextConfigs[config.scene].description,
      personality_prompt: config.personality_prompt || '',
      preference_prompt: config.preference_prompt || '',
      is_default: false,
    });
  });
  return nextConfigs;
};

const promptConfigService = {
  async getConfigs() {
    const [scenesResponse, configsResponse] = await Promise.all([
      apiRequest('/ai-prompt-config/scenes'),
      apiRequest(`/ai-prompt-config/user/${DEFAULT_USER_ID}`),
    ]);

    if (scenesResponse.error) {
      throw new Error(scenesResponse.error);
    }

    if (configsResponse.error) {
      throw new Error(configsResponse.error);
    }

    const defaults = mapSceneDefaults(scenesResponse.data || []);
    const activeConfigs = (configsResponse.data || []).filter((config) => config.is_active);
    return mapActiveConfigs(defaults, activeConfigs);
  },

  async updateScene(scene, payload) {
    if (!(scene in DEFAULT_PROMPT_CONFIGS)) {
      throw new Error('不支持的助手场景');
    }

    const currentConfigs = await this.getConfigs();
    const currentConfig = currentConfigs[scene];
    const nextPayload = {
      name: (payload?.name || currentConfig.name || `${currentConfig.label} 助手`).trim(),
      personality_prompt:
        typeof payload?.personality_prompt === 'string' ? payload.personality_prompt : currentConfig.personality_prompt,
      preference_prompt:
        typeof payload?.preference_prompt === 'string' ? payload.preference_prompt : currentConfig.preference_prompt,
      description: typeof payload?.description === 'string' ? payload.description : currentConfig.description,
    };

    if (currentConfig.id) {
      const response = await apiRequest(`/ai-prompt-config/user/${DEFAULT_USER_ID}/${currentConfig.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...nextPayload,
          description: nextPayload.description || null,
          personality_prompt: nextPayload.personality_prompt || null,
          preference_prompt: nextPayload.preference_prompt || null,
          is_active: true,
        }),
      });

      if (response.error) {
        throw new Error(response.error);
      }
    } else {
      const response = await apiRequest('/ai-prompt-config/', {
        method: 'POST',
        body: JSON.stringify({
          user_id: DEFAULT_USER_ID,
          scene,
          ...nextPayload,
          description: nextPayload.description || null,
          personality_prompt: nextPayload.personality_prompt || null,
          preference_prompt: nextPayload.preference_prompt || null,
          is_active: true,
        }),
      });

      if (response.error) {
        throw new Error(response.error);
      }
    }

    return this.getConfigs();
  },

  async resetScene(scene) {
    const currentConfigs = await this.getConfigs();
    const currentConfig = currentConfigs[scene];

    if (!currentConfig?.id) {
      return currentConfigs;
    }

    const response = await apiRequest(`/ai-prompt-config/user/${DEFAULT_USER_ID}/${currentConfig.id}`, {
      method: 'DELETE',
    });

    if (response.error) {
      throw new Error(response.error);
    }

    return this.getConfigs();
  },
};

export default promptConfigService;
