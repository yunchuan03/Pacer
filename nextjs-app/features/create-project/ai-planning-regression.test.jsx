import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { generatePlan, revisePlan } from '@/services/aiProjectService';

describe('AI planning regression', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls ai planning endpoint with X-User-Id header and returns plan payload', async () => {
    localStorage.setItem('user_id', '42');
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ plan_id: 'p-1', tasks: [{ id: 1, title: 'task-1' }] }),
    });

    const result = await generatePlan({
      goal: '完成 openai 接口适配',
      end_date: '2026-05-01',
      available_hours_per_day: 2,
      project_type: 'learning',
      priority: 'high',
      additional_context: '希望更强调实战和上线交付',
    });

    expect(result).toEqual({ plan_id: 'p-1', tasks: [{ id: 1, title: 'task-1' }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, options] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('http://localhost:8000/ai_project/generate_plan');
    expect(options.method).toBe('POST');
    expect(options.headers['X-User-Id']).toBe('42');
    expect(JSON.parse(options.body)).toEqual({
      user_id: 1,
      goal: '完成 openai 接口适配',
      end_date: '2026-05-01',
      priority: 'high',
      project_type: 'learning',
      daily_hours: 2,
      current_level: null,
      preferred_learning_style: null,
      additional_context: '希望更强调实战和上线交付',
    });
  });

  it('throws message when ai planning endpoint returns error', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ detail: 'internal error' }),
    });

    await expect(
      generatePlan({
        goal: 'g',
        end_date: '2026-05-01',
      })
    ).rejects.toThrow('internal error');
  });

  it('calls revise plan endpoint with original request, current plan and feedback', async () => {
    localStorage.setItem('user_id', '9');
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ project: { name: '修订版' }, tasks: [{ title: 'task-2', order: 1 }] }),
    });

    const result = await revisePlan({
      originalRequest: {
        goal: '做一个可上线的 AI 项目管理器',
        end_date: '2026-05-10',
        available_hours_per_day: 2.5,
        project_type: 'work',
        priority: 'high',
        additional_context: '希望偏重实战',
      },
      currentPlan: {
        project: { name: '初版计划' },
        tasks: [{ title: 'task-1', order: 1 }],
      },
      feedback: '任务拆得更细一些，并优先安排上线相关内容。',
    });

    expect(result).toEqual({ project: { name: '修订版' }, tasks: [{ title: 'task-2', order: 1 }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, options] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('http://localhost:8000/ai_project/revise_plan');
    expect(options.method).toBe('POST');
    expect(options.headers['X-User-Id']).toBe('9');
    expect(JSON.parse(options.body)).toEqual({
      original_request: {
        user_id: 1,
        goal: '做一个可上线的 AI 项目管理器',
        end_date: '2026-05-10',
        priority: 'high',
        project_type: 'work',
        daily_hours: 2.5,
        current_level: null,
        preferred_learning_style: null,
        additional_context: '希望偏重实战',
      },
      current_plan: {
        project: { name: '初版计划' },
        tasks: [{ title: 'task-1', order: 1 }],
      },
      feedback: '任务拆得更细一些，并优先安排上线相关内容。',
    });
  });
});
