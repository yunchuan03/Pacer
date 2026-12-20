'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { format, startOfDay } from 'date-fns';
import { getPlanningInputs } from '@/services/scheduleApi';
import { todayChoices } from '../utils/taskForecast';
import { voluntaryStep } from '../utils/nextStep';
import { adjustedPlan, changeForToday, deadlineChoice, withoutAgent } from '../utils/dayChange';
import { recordAgentFeedback } from '../utils/agentMemory';
import useScheduleAgent from './useScheduleAgent';
import { dayRoutes } from '../utils/dayRoutes';
import { readDayChange, readDayChoice, saveDayChange, saveDayChoice } from '../utils/planningPreference';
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
  const [record, setRecord] = useState(() => readDayChange(today, now));
  const change = record.date === today ? record.value : null;
  const activeChoice = choice.date === today ? choice : null;
  const saveChange = useCallback((value, previous = null) => {
    const next = { date: today, value, previous };
    setRecord(next);
    saveDayChange(next);
    setNow(new Date());
  }, [today]);
  const choose = useCallback((selection) => {
    if (change?.goal || change?.priority || change?.agent) {
      const remaining = { ...withoutAgent(change) };
      delete remaining.goal;
      delete remaining.priority;
      delete remaining.ai;
      saveChange(Object.keys(remaining).length ? remaining : null);
    }
    setChoice({ date: today, ...selection });
    saveDayChoice(today, selection);
  }, [today, change, saveChange]);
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
    const result = adjustedPlan(enabled ? snapshot : { ...snapshot, tasks: [] }, now, currentDate,
      activeChoice, enabled ? change : null);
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
    const adjustable = enabled && index === 0 && !change?.one && !day.rest;
    const choices = adjustable ? todayChoices(result) : [];
    const compareRoutes = (destination) => adjustable ? dayRoutes(result.inputs, result, destination) : [];
    const conflict = adjustable ? deadlineChoice(result) : null;
    const inputs = enabled ? result.inputs : snapshot;
    const offer = index === 0 ? voluntaryStep({ ...result, inputs }) : null;
    return { ...result, change: index === 0 ? result.change : null, compareRoutes, day, enabled, releasable, choices, firstBlocks,
      inputs, offer, conflict, week: result.days.slice(from, from + 7) };
  }, [snapshot, now, currentDate, past, dateKey, events, activeChoice, change]);

  const agent = useScheduleAgent({ input: snapshot, plan, choice: activeChoice, change, saveChange, today,
    dateKey, busy: busy || loading || refreshing });
  const adjust = (request) => {
    const instant = new Date();
    if (!plan?.enabled || dateKey !== today || format(instant, 'yyyy-MM-dd') !== today) {
      throw new Error('日期已变化，请回到今天再调整。');
    }
    agent.cancel();
    const value = changeForToday(snapshot, instant, activeChoice, plan.change, request);
    recordAgentFeedback(request.type);
    saveChange(value, change);
  };

  return { plan, error, refreshing, retry, adjust, agent,
    resetChange: () => saveChange(null),
    undoChange: () => {
      agent.dismiss();
      saveChange(agent.settings.enabled ? record.previous : withoutAgent(record.previous));
    },
    finishOne: (key) => {
      if (change?.one?.key === key) saveChange({ ...change, one: { ...change.one, finished: true } });
    },
    chooseTasks: (tasks) => choose({ tasks }),
    chooseRoute: (route) => choose({ route }),
  };
}
