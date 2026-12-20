import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { getPlanningInputs } from '@/services/scheduleApi';
import { saveDayChange, saveDayChoice } from '@/features/schedule-planning/utils/planningPreference';
import ProjectTimeline from './ProjectTimeline';

vi.mock('@/services/scheduleApi', () => ({ getPlanningInputs: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

it('uses the same daily selection and completion estimate as the schedule, including a meeting', async () => {
  const day = '2026-12-23';
  vi.setSystemTime(new Date(day + 'T09:00:00'));
  const project = { id: 4, end_date: '2026-12-25' };
  getPlanningInputs.mockResolvedValue({ data: {
    tasks: [{ kind: 'task', id: 7, title: '配图', project_id: 4, estimated_hours: 6, end_date: project.end_date }],
    events: [{ source_type: 'custom', start_time: day + 'T14:00:00', end_time: day + 'T15:00:00', status: 'pending' }],
    daily_preferences: [],
  } });
  saveDayChoice(day, { route: { kind: 'goal', ids: [4] } });
  const first = render(<ProjectTimeline project={project} />);
  await screen.findByText(/预计今天 18:00 完成/);
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link')).toHaveTextContent('6h');
  first.unmount();
  saveDayChange({ date: day, value: { pause: 'pause' } });
  const paused = render(<ProjectTimeline project={project} />);
  await screen.findByText(/预计12月25日 12:00 完成/);
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/schedule?date=2026-12-24');
  paused.unmount();
  saveDayChange({ date: day });
  saveDayChoice(day, { tasks: [] });
  render(<ProjectTimeline project={project} />);
  await screen.findByText(/预计12月25日 12:00 完成/);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/schedule?date=2026-12-24');
});
