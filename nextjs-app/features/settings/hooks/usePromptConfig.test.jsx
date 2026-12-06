import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePromptConfig } from './usePromptConfig';

const promptServiceMocks = vi.hoisted(() => ({
  getConfigs: vi.fn(),
  updateScene: vi.fn(),
  resetScene: vi.fn(),
}));

vi.mock('@/services/promptConfigService', () => ({
  DEFAULT_PROMPT_CONFIGS: {
    plan_generate: {
      id: null,
      scene: 'plan_generate',
      label: '计划生成',
      name: '默认项目助手',
      description: '负责生成项目初版规划。',
      personality_prompt: '',
      preference_prompt: '',
      is_active: false,
      is_default: true,
    },
    plan_revise: {
      id: null,
      scene: 'plan_revise',
      label: '计划修订',
      name: '默认修订助手',
      description: '负责根据反馈修订项目规划。',
      personality_prompt: '',
      preference_prompt: '',
      is_active: false,
      is_default: true,
    },
  },
  default: {
    getConfigs: promptServiceMocks.getConfigs,
    updateScene: promptServiceMocks.updateScene,
    resetScene: promptServiceMocks.resetScene,
  },
}));

describe('usePromptConfig', () => {
  beforeEach(() => {
    promptServiceMocks.getConfigs.mockReset();
    promptServiceMocks.updateScene.mockReset();
    promptServiceMocks.resetScene.mockReset();
    promptServiceMocks.getConfigs.mockResolvedValue({
      plan_generate: {
        id: null,
        scene: 'plan_generate',
        label: '计划生成',
        name: '默认项目助手',
        description: '负责生成项目初版规划。',
        personality_prompt: '',
        preference_prompt: '',
        is_active: false,
        is_default: true,
      },
      plan_revise: {
        id: null,
        scene: 'plan_revise',
        label: '计划修订',
        name: '默认修订助手',
        description: '负责根据反馈修订项目规划。',
        personality_prompt: '',
        preference_prompt: '',
        is_active: false,
        is_default: true,
      },
    });
  });

  it('loads assistant scenes', async () => {
    const { result } = renderHook(() => usePromptConfig());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.sceneOptions).toEqual([
      { key: 'plan_generate', label: '计划生成' },
      { key: 'plan_revise', label: '计划修订' },
    ]);
  });

  it('updates assistant settings by scene', async () => {
    promptServiceMocks.updateScene.mockResolvedValue({
      plan_generate: {
        id: 11,
        scene: 'plan_generate',
        label: '计划生成',
        name: '执行教练',
        description: '负责生成项目初版规划。',
        personality_prompt: '保持专业稳健',
        preference_prompt: '优先给最短交付路径',
        is_active: true,
        is_default: false,
      },
      plan_revise: {
        id: null,
        scene: 'plan_revise',
        label: '计划修订',
        name: '默认修订助手',
        description: '负责根据反馈修订项目规划。',
        personality_prompt: '',
        preference_prompt: '',
        is_active: false,
        is_default: true,
      },
    });

    const { result } = renderHook(() => usePromptConfig());

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.updateScenePrompt('plan_generate', {
        name: '执行教练',
        personality_prompt: '保持专业稳健',
        preference_prompt: '优先给最短交付路径',
        description: '负责生成项目初版规划。',
      });
    });

    expect(promptServiceMocks.updateScene).toHaveBeenCalledWith('plan_generate', {
      name: '执行教练',
      personality_prompt: '保持专业稳健',
      preference_prompt: '优先给最短交付路径',
      description: '负责生成项目初版规划。',
    });
    expect(result.current.configs.plan_generate.personality_prompt).toBe('保持专业稳健');
    expect(result.current.configs.plan_generate.preference_prompt).toBe('优先给最短交付路径');
  });
});
