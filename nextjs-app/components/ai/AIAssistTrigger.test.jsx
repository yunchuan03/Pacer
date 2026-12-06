import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AIAssistTrigger from './AIAssistTrigger';
import { requestAIAssistEdit } from '@/services/aiAssistService';

vi.mock('@/services/aiAssistService', () => ({
  requestAIAssistEdit: vi.fn(),
}));

describe('AIAssistTrigger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens modal, fetches AI suggestions via quick prompt, and applies chosen suggestion', async () => {
    const onApply = vi.fn();
    requestAIAssistEdit.mockResolvedValue({
      scene: 'project_meta',
      summary: '建议聚焦可交付成果来命名项目',
      suggestions: [
        {
          title: '实战交付导向',
          value: '个人 AI 规划台云端上线',
          secondary_value: '完成 Supabase 迁移、口令保护与手机 PWA 上线',
          rationale: '强调可验证的交付里程碑',
        },
      ],
    });

    render(
      <AIAssistTrigger
        scene="project_meta"
        buttonLabel="AI 帮起名"
        dialogTitle="AI 帮我想项目定位与命名"
        fieldLabel="项目名称"
        currentValue="新项目"
        onApply={onApply}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'AI 帮起名' }));
    expect(screen.getByRole('dialog', { name: 'AI 帮我想项目定位与命名' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '换几个更有行动感的项目名称与清晰定位' }));

    await waitFor(() => {
      expect(requestAIAssistEdit).toHaveBeenCalledWith(
        expect.objectContaining({
          scene: 'project_meta',
          currentValue: '新项目',
          userInstruction: '换几个更有行动感的项目名称与清晰定位',
        })
      );
      expect(screen.getByText('个人 AI 规划台云端上线')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '采纳此方案' }));
    await waitFor(() => {
      expect(onApply).toHaveBeenCalledWith(
        expect.objectContaining({
          value: '个人 AI 规划台云端上线',
          secondary_value: '完成 Supabase 迁移、口令保护与手机 PWA 上线',
        })
      );
    });
  });
});
