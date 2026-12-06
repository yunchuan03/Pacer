import { describe, it, expect, vi } from 'vitest';
import { batchApproveCandidateProjects } from './batchApproveCandidates';

describe('batchApproveCandidateProjects', () => {
  it('creates all candidates sequentially and continues when one fails', async () => {
    const projects = [
      { id: 'p1', title: '项目一', goal: '完成目标一', suggestedDays: 10, availableHoursPerDay: 1.5 },
      { id: 'p2', title: '项目二', goal: '完成目标二', suggestedDays: 14, availableHoursPerDay: 2 },
      { id: 'p3', title: '项目三', goal: '完成目标三', suggestedDays: 7, availableHoursPerDay: 1 },
    ];

    const createWithPlan = vi
      .fn()
      .mockResolvedValueOnce({ data: { id: 1, name: '项目一' }, error: null })
      .mockResolvedValueOnce({ data: null, error: 'AI 超时' })
      .mockResolvedValueOnce({ data: { id: 3, name: '项目三' }, error: null });

    const onProgress = vi.fn();
    const onItemSuccess = vi.fn();
    const onItemError = vi.fn();

    const result = await batchApproveCandidateProjects(projects, {
      userId: 1,
      createWithPlan,
      onProgress,
      onItemSuccess,
      onItemError,
    });

    expect(result.total).toBe(3);
    expect(result.succeeded).toHaveLength(2);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toMatchObject({ candidateKey: 'p2', error: 'AI 超时' });
    expect(onProgress).toHaveBeenCalledTimes(3);
    expect(onItemSuccess).toHaveBeenCalledTimes(2);
    expect(onItemError).toHaveBeenCalledTimes(1);
  });
});
