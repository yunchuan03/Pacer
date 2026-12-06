import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import useUnscheduledTasks from './useUnscheduledTasks';
import { getUnscheduledTasks } from '@/services/scheduleApi';

vi.mock('@/services/scheduleApi', () => ({
  getUnscheduledTasks: vi.fn(),
  createScheduleEvent: vi.fn(),
  decomposeTaskForSchedule: vi.fn(),
  deleteScheduleEvent: vi.fn(),
  generateDailySchedule: vi.fn(),
  getDailySchedule: vi.fn(),
  getDayPreference: vi.fn(),
  manageTaskTimer: vi.fn(),
  updateScheduleEvent: vi.fn(),
  updateScheduleSubtaskStatus: vi.fn(),
  updateScheduleTaskStatus: vi.fn(),
}));

describe('useUnscheduledTasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads unscheduled tasks from shared scheduleApi', async () => {
    getUnscheduledTasks.mockResolvedValue({
      data: [
        { id: 2, title: '第二项任务', order: 2 },
        { id: 1, title: '第一项任务', order: 1 },
      ],
      error: null,
    });

    const { result } = renderHook(() => useUnscheduledTasks());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(getUnscheduledTasks).toHaveBeenCalled();
    expect(result.current.tasks).toEqual([
      { id: 1, title: '第一项任务', order: 1 },
      { id: 2, title: '第二项任务', order: 2 },
    ]);
    expect(result.current.error).toBeNull();
  });

  it('exposes error when request returns business error', async () => {
    getUnscheduledTasks.mockResolvedValue({
      data: null,
      error: 'backend failed',
    });

    const { result } = renderHook(() => useUnscheduledTasks());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.tasks).toEqual([]);
    expect(result.current.error).toContain('backend failed');
  });

  it('removes scheduled task from local library state immediately', async () => {
    getUnscheduledTasks.mockResolvedValue({
      data: [
        { id: 1, title: '第一项任务', order: 1 },
        { id: 2, title: '第二项任务', order: 2 },
      ],
      error: null,
    });

    const { result } = renderHook(() => useUnscheduledTasks());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    act(() => {
      result.current.removeTaskById(1);
    });

    await waitFor(() => {
      expect(result.current.tasks).toEqual([{ id: 2, title: '第二项任务', order: 2 }]);
    });
  });
});
