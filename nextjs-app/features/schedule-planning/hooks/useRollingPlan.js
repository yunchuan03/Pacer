'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { format, startOfDay } from 'date-fns';
import { getPlanningInputs } from '@/services/scheduleApi';
import { todayChoices } from '../utils/taskForecast';
import { buildRollingPlan } from '../utils/rollingPlan';
import { dayRoutes } from '../utils/dayRoutes';
import { readDayChoice, saveDayChoice } from '../utils/planningPreference';
import { TASK_LIBRARY_REFRESH_EVENT } from '../constants';

export default function useRollingPlan({ currentDate, busy, loading, events }) {
  const [now, setNow] = useState(() => new Date());
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  const dateKey = format(currentDate, 'yyyy-MM-dd');
  const today = format(now, 'yyyy-MM-dd');
  const [choice, setChoice] = useState(() => ({ date: today, ...readDayChoice(today) }));
  const { tasks: todayTasks, route } = choice.date === today ? choice : {};
  const choose = useCallback((selection) => {
    setChoice({ date: today, ...selection });
    saveDayChoice(today, selection);
  }, [today]);
  const past = currentDate < startOfDay(now);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener(TASK_LIBRARY_REFRESH_EVENT, retry);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener(TASK_LIBRARY_REFRESH_EVENT, retry);
    };
  }, [retry]);

  useEffect(() => {
    if (busy || loading || past) return;
    let disposed = false;
    setRefreshing(true);
    getPlanningInputs(today).then((result) => {
      if (disposed) return;
      const data = result?.data;
      const valid = Array.isArray(data?.tasks) && Array.isArray(data?.daily_preferences) && Array.isArray(data?.events);
      setSnapshot(valid && !result?.error ? data : null);
      setError(result?.error || (valid ? '' : '暂时无法读取项目进度。'));
      setNow(new Date());
    }).catch(() => {
      if (!disposed) {
        setSnapshot(null);
        setError('暂时无法读取项目进度。');
      }
    }).finally(() => { if (!disposed) setRefreshing(false); });
    return () => { disposed = true; };
  }, [busy, loading, past, today, revision, events]);

  const plan = useMemo(() => {
    if (!snapshot || past) return null;
    const enabled = snapshot.auto_schedule_enabled !== false;
    const result = buildRollingPlan(enabled ? snapshot : { ...snapshot, tasks: [] }, now, currentDate, todayTasks, route);
    const index = result.days.findIndex((day) => day.key === dateKey);
    if (index < 0) return null;
    const day = result.days[index];
    const firstBlocks = new Map();
    for (const block of day.blocks) {
      if (!block.reservation && !firstBlocks.has(block.key)) firstBlocks.set(block.key, block);
    }
    const from = Math.floor(index / 7) * 7;
    const keys = new Set(snapshot.tasks.map((task) => task.kind + ':' + task.id));
    const releasable = events.filter((event) => event.status === 'pending' && !event.actual_start_time &&
      !event.work_log?.elapsed_seconds && keys.has(event.source_type + ':' + event.source_id));
    const choices = enabled && !day.rest && index === 0 ? todayChoices(result) : [];
    const compareRoutes = (destination) => enabled && index === 0 ? dayRoutes(snapshot, result, destination) : [];
    return { ...result, compareRoutes, day, enabled, releasable, choices, firstBlocks,
      inputs: snapshot, week: result.days.slice(from, from + 7) };
  }, [snapshot, now, currentDate, past, dateKey, events, todayTasks, route]);

  return { plan, error, refreshing, retry,
    chooseTasks: (tasks) => choose({ tasks }),
    chooseRoute: (route) => choose({ route }),
  };
}
