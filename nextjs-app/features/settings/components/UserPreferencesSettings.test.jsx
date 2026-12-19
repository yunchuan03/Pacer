import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { apiRequest } from '@/services/http';
import UserPreferencesSettings from './UserPreferencesSettings';

vi.mock('@/hooks/useForegroundSync', () => ({ default: vi.fn() }));
vi.mock('@/services/http', () => ({ apiRequest: vi.fn() }));

describe('daily capacity preferences', () => {
  let days;
  beforeEach(() => {
    days = Array.from({ length: 7 }, (_, index) => ({
      day_of_week: index + 1, is_workday: index < 5, max_daily_hours: index < 5 ? 8 : 0,
      work_slots: [{ start_time: '09:00', end_time: '18:00' }],
      break_slots: [{ start_time: '12:00', end_time: '13:00', break_type: 'lunch' }],
      date_overrides: { '2026-12-14': { start_time: '08:00', end_time: '12:00', max_daily_hours: 3 } },
    }));
    apiRequest.mockImplementation(async (_, options) => {
      if (options.method === 'PUT') days = JSON.parse(options.body).daily_preferences;
      return { data: { daily_preferences: days, auto_schedule_enabled: true, default_task_duration: 1 } };
    });
  });

  it('sets working days together while preserving time slots, date exceptions, breaks and rest days', async () => {
    render(<UserPreferencesSettings />);
    const original = structuredClone(days);
    fireEvent.click(await screen.findByRole('button', { name: '统一设置工作日' }));
    fireEvent.change(screen.getByLabelText('工作上限（小时）'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('最晚结束'), { target: { value: '20:00' } });
    fireEvent.click(screen.getByRole('button', { name: '保存弹性安排' }));
    await waitFor(() => expect(screen.getAllByText('弹性 · 4 小时')).toHaveLength(5));
    expect(days.slice(5)).toEqual(original.slice(5));
    expect(days.slice(0, 5)).toEqual(original.slice(0, 5).map((day) => ({
      ...day, max_daily_hours: 4, flexible_window: { start_time: '09:00', end_time: '20:00' },
    })));
    fireEvent.click(screen.getByRole('button', { name: '展开/收起 周一 的设置' }));
    fireEvent.click(screen.getByRole('button', { name: '调整工作量' }));
    fireEvent.click(screen.getByRole('button', { name: '恢复分时段' }));
    await screen.findByText('工作时间段');
    expect(days[0].flexible_window).toBeNull();
    expect(days[0].work_slots).toEqual(original[0].work_slots);
    expect(days[1].flexible_window.end_time).toBe('20:00');
  });
});
