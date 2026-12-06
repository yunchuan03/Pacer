import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UserPersonaSettings from './UserPersonaSettings';
import * as userPersonaService from '@/services/userPersonaService';

vi.mock('@/services/userPersonaService', async (importOriginal) => {
  const actual = await importOriginal();
  const mockGet = vi.fn();
  const mockUpdate = vi.fn();
  const mockClear = vi.fn();
  return {
    ...actual,
    getUserPersona: mockGet,
    updateUserPersona: mockUpdate,
    clearUserPersona: mockClear,
    default: {
      ...actual.default,
      getUserPersona: mockGet,
      updateUserPersona: mockUpdate,
      clearUserPersona: mockClear,
    },
  };
});

const SAMPLE_PERSONA = {
  memory_enabled: true,
  identity_and_skills: '',
  execution_style: '',
  rhythm_and_energy: '',
  long_term_constraints: [],
  decision_preferences: [],
  custom_notes: '全栈开发者，偏重实战闭环',
  memory_entries: [
    {
      id: 'mem-1',
      fact: '偏好 45 分钟短冲刺节奏',
      category: 'rhythm',
      source: 'conversation',
      updated_at: '2026-11-28T09:00:00Z',
    },
    {
      id: 'mem-2',
      fact: '周末下午预留复盘时间',
      category: 'schedule',
      source: 'conversation',
      updated_at: '2026-11-28T10:00:00Z',
    },
  ],
};

describe('UserPersonaSettings (Codex-style simplified memory)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userPersonaService.getUserPersona.mockResolvedValue(SAMPLE_PERSONA);
    userPersonaService.updateUserPersona.mockImplementation(async (payload) => ({
      ...SAMPLE_PERSONA,
      ...payload,
    }));
    userPersonaService.clearUserPersona.mockResolvedValue({
      ...SAMPLE_PERSONA,
      custom_notes: '',
      memory_entries: [],
    });
  });

  it('renders unified persona note and memory list without rigid dimension forms', async () => {
    render(<UserPersonaSettings />);

    expect(await screen.findByDisplayValue('全栈开发者，偏重实战闭环')).toBeInTheDocument();
    expect(screen.getByText('偏好 45 分钟短冲刺节奏')).toBeInTheDocument();
    expect(screen.getByText('周末下午预留复盘时间')).toBeInTheDocument();
    expect(screen.queryByLabelText('长期硬性约束')).not.toBeInTheDocument();
  });

  it('toggles memory_enabled switch and persists immediately', async () => {
    render(<UserPersonaSettings />);

    const toggle = await screen.findByRole('switch', { name: '自动记忆' });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(userPersonaService.updateUserPersona).toHaveBeenCalledWith({ memory_enabled: false });
    });
  });

  it('edits unified persona note and saves', async () => {
    render(<UserPersonaSettings />);

    const noteInput = await screen.findByLabelText('我的画像');
    fireEvent.change(noteInput, { target: { value: '独立开发者，工作日仅晚间推进' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(userPersonaService.updateUserPersona).toHaveBeenCalledWith(
        expect.objectContaining({
          custom_notes: '独立开发者，工作日仅晚间推进',
        })
      );
    });
  });

  it('deletes a single memory entry and adds a manual memory entry', async () => {
    render(<UserPersonaSettings />);

    const deleteBtn = await screen.findByRole('button', {
      name: '删除记忆：偏好 45 分钟短冲刺节奏',
    });
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(userPersonaService.updateUserPersona).toHaveBeenCalledWith({
        memory_entries: [SAMPLE_PERSONA.memory_entries[1]],
      });
    });

    fireEvent.change(screen.getByLabelText('添加一条记忆'), {
      target: { value: '避免太碎的 15 分钟切片' },
    });
    fireEvent.click(screen.getByRole('button', { name: '添加记忆' }));

    await waitFor(() => {
      expect(userPersonaService.updateUserPersona).toHaveBeenCalledWith(
        expect.objectContaining({
          memory_entries: expect.arrayContaining([
            expect.objectContaining({ fact: '避免太碎的 15 分钟切片' }),
          ]),
        })
      );
    });
  });

  it('passes current persona to renderAIAssistButton and applies refined note', async () => {
    const renderAIAssistButton = vi.fn(({ currentPersona, onApplyRefined }) => (
      <button
        type="button"
        data-testid="ai-refine-trigger"
        data-note={currentPersona.custom_notes}
        onClick={() => onApplyRefined({ custom_notes: 'AI 精炼后的画像' })}
      >
        AI 帮我整理
      </button>
    ));

    render(<UserPersonaSettings renderAIAssistButton={renderAIAssistButton} />);

    const trigger = await screen.findByTestId('ai-refine-trigger');
    expect(trigger).toHaveAttribute('data-note', '全栈开发者，偏重实战闭环');
    fireEvent.click(trigger);

    expect(screen.getByDisplayValue('AI 精炼后的画像')).toBeInTheDocument();
  });
});
