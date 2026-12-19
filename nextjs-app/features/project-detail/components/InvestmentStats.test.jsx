import { expect, it } from 'vitest';
import { calculateInvestmentMetrics } from './InvestmentStats';

it('keeps completion, remaining estimates, booked work and historical time independent', () => {
  const project = {
    tasks: [
      { status: 'completed', estimated_hours: 1 },
      { status: 'in_progress', estimated_hours: 4, subtasks: [
        { status: 'completed', estimated_hours: 2 },
        { status: 'in_progress', estimated_hours: 2, remaining_minutes: 35 },
      ] },
      { status: 'pending' },
    ],
  };
  const at = (time) => new Date('2026-12-21T' + time + ':00');
  const past = { start_time: at('09:00'), end_time: at('10:00'), status: 'completed' };
  const stats = calculateInvestmentMetrics([
    past,
    { ...past, work_log: { completion: 'segment', elapsed_seconds: 900 } },
    { ...past, actual_start_time: at('09:00'), actual_end_time: at('09:10') },
    { ...past, status: 'canceled' },
    { status: 'pending', start_time: at('11:00'), end_time: at('11:35') },
  ], project, at('10:30'));
  expect(stats).toMatchObject({
    total: 3, completed: 1, remaining: 35, unestimated: 1, scheduledMinutes: 35, plannedHours: 5, historicalSeconds: 1500,
  });
  expect(stats.last7DaysData.at(-1).completed).toBe(2);
});
