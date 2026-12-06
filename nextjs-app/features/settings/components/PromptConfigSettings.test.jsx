import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PromptConfigSettings from './PromptConfigSettings';

const promptConfigHookMock = vi.hoisted(() => ({
  value: {
    configs: {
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
    sceneOptions: [
      { key: 'plan_generate', label: '计划生成' },
      { key: 'plan_revise', label: '计划修订' },
    ],
    isLoading: false,
    isSaving: false,
    error: null,
    updateScenePrompt: vi.fn(),
    resetScenePrompt: vi.fn(),
  },
}));

vi.mock('../hooks/usePromptConfig', () => ({
  default: () => promptConfigHookMock.value,
}));

describe('PromptConfigSettings', () => {
  it('shows locked rules note and editable text fields and switches scenes', () => {
    render(<PromptConfigSettings />);

    expect(screen.queryByText(/System Prompt/i)).not.toBeInTheDocument();
    expect(screen.getByText('输出规则已锁定')).toBeInTheDocument();
    expect(screen.getByText('性格设定')).toBeInTheDocument();
    expect(screen.getByText('偏好设定')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '计划修订' }));
    expect(screen.getByText('负责根据反馈修订项目规划。')).toBeInTheDocument();
  });
});
