'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { getCurrentUserId } from '@/services/userSession';
import { adjustedPlan, withoutAgent } from '../utils/dayChange';
import { runScheduleAgent } from '../utils/scheduleAgent';
import { readAgentSettings, recordAgentFeedback, rememberRevision, reserveAutomaticRun } from '../utils/agentMemory';

// Clock ticks move local blocks. Only changed work or a new part of the day
// merits another model run. Do not store user text in the deduplication key.
function revisionOf(input, period) {
  if (!input) return '';
  return JSON.stringify([period,
    input.tasks.map((t) => [t.kind, t.id, t.project_id, t.start_date, t.end_date, t.priority, t.remaining_minutes,
      t.estimated_hours, t.blocking_tasks?.length, t.defer_until]),
    input.events.map((e) => [e.id, e.start_time, e.end_time, e.status]),
    input.habits?.map((h) => [h.id, h.start_time, h.end_time, h.repeat_days]),
    input.daily_preferences.map((d) => [d.day_of_week, d.is_workday, d.max_daily_hours,
      d.work_slots?.map((s) => [s.start_time, s.end_time]), d.break_slots?.map((s) => [s.start_time, s.end_time]),
      d.flexible_window, d.date_overrides]),
  ]);
}

export default function useScheduleAgent({ input, plan, choice, change, saveChange, today, dateKey, busy }) {
  const [settings, setSettings] = useState(readAgentSettings);
  const [status, setStatus] = useState({});
  const [editing, setEditing] = useState(false);
  const [visible, setVisible] = useState(true);
  const active = useRef(null);
  const hour = plan?.now.getHours();
  const period = hour < 12 ? 0 : hour < 18 ? 1 : 2;
  const revision = useMemo(() => settings.enabled ? revisionOf(input, period) : '', [input, period, settings.enabled]);
  const live = useRef(null);
  const cancel = useCallback(() => {
    if (!active.current) return;
    active.current.abort();
    active.current = null;
    setStatus({});
  }, []);
  useEffect(() => {
    live.current = { input, plan, choice, change, saveChange, today, dateKey, revision, settings, busy };
  });
  useEffect(() => {
    const update = () => {
      cancel();
      const next = readAgentSettings();
      setSettings(next);
      setStatus({});
      const current = live.current;
      if (!next.enabled && current.change?.agent) current.saveChange(withoutAgent(current.change));
    };
    const sync = (event) => {
      if (!event.key || event.key === 'schedule:agent:settings:u' + getCurrentUserId()) update();
    };
    const visibility = () => setVisible(!document.hidden);
    visibility();
    window.addEventListener('schedule-agent-settings', update);
    window.addEventListener('storage', sync);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('schedule-agent-settings', update);
      window.removeEventListener('storage', sync);
      document.removeEventListener('visibilitychange', visibility);
      active.current?.abort();
      active.current = null;
    };
  }, [cancel]);

  useEffect(() => { cancel(); }, [revision, dateKey, choice, change, busy, cancel]);
  const run = useCallback(async (instruction, intention, automatic = false) => {
    const current = live.current;
    const { input, choice, change, settings, today, revision } = current;
    if (!settings.enabled || !current.plan?.enabled || today !== current.dateKey || current.busy) return false;
    if (automatic && (active.current || document.hidden || navigator.onLine === false ||
      !reserveAutomaticRun(today, revision))) return false;
    if (!automatic) rememberRevision(today, revision);
    cancel();
    const user = getCurrentUserId();
    const controller = new AbortController();
    active.current = controller;
    setStatus({ thinking: true, automatic });
    const timer = window.setTimeout(() => controller.abort(), 60000);
    try {
      // Native providers may complete after cancellation. Stop waiting now,
      // and check the signal again in the loop before taking another action.
      const aborted = new Promise((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('规划已取消。')), { once: true });
      });
      const result = await Promise.race([aborted, runScheduleAgent({
        input, now: new Date(), choice, change, settings, instruction, intention, signal: controller.signal,
      })]);
      const latest = live.current;
      const instant = new Date();
      if (controller.signal.aborted || latest.revision !== revision || latest.busy || latest.choice !== choice ||
        latest.change !== change || getCurrentUserId() !== user || latest.dateKey !== today ||
        format(instant, 'yyyy-MM-dd') !== today || !latest.settings.enabled) {
        throw new Error('日程已变化，请按现在的空档重排。');
      }
      const proposed = result.change;
      if (!result.keep || ['away', 'minutes', 'window'].includes(intention?.type)) {
        const verified = adjustedPlan(latest.input, instant, instant, choice, proposed);
        if ((proposed?.agent && !verified.change?.agent) || (proposed?.one && !verified.days[0].planned)) {
          throw new Error('空档已变化，已保留当前安排。');
        }
        latest.saveChange(proposed, change);
        if (intention) recordAgentFeedback(intention.type);
      }
      setStatus({ message: result.keep ? '已复核，保留当前安排。' : '', automatic });
      return true;
    } catch (problem) {
      if (active.current !== controller) return false;
      const message = controller.signal.aborted ? '规划超时，已保留本地安排。' : problem.message;
      setStatus({ message, automatic, failed: true });
      if (!automatic) throw new Error(message);
      return false;
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) active.current = null;
    }
  }, [cancel]);

  const eligible = settings.enabled && visible && !editing && !busy && plan?.enabled && today === dateKey
    && !plan.day.rest && plan.day.available >= 15 && !plan.conflict && !choice?.route && !choice?.tasks
    && !change?.goal && !change?.priority && !change?.one && plan.choices.some((row) => !row.fixed);
  useEffect(() => {
    if (!eligible) return;
    const timer = window.setTimeout(() => { void run('', null, true); }, 800);
    return () => window.clearTimeout(timer);
  }, [eligible, today, revision, run]);

  return { settings, ...status, run, cancel, setEditing,
    dismiss: () => {
      cancel();
      if (settings.enabled) rememberRevision(today, revision);
      recordAgentFeedback('undo');
    } };
}
