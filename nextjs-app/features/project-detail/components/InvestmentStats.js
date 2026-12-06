'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { addWeeks, subDays, format, startOfWeek, isSameDay, differenceInMilliseconds } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { PanelSection } from '@/components/layout/PanelSection';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { getProjectEvents } from '../services/projectDetailScheduleService';

const calculateInvestmentMetrics = (events, project) => {
  const today = new Date();
  const last7DaysMap = new Map();
  for (let i = 6; i >= 0; i--) {
    const date = subDays(today, i);
    last7DaysMap.set(format(date, 'yyyy-MM-dd'), { day: format(date, 'EEE', { locale: zhCN }), hours: 0 });
  }

  const startOfThisWeek = startOfWeek(today, { weekStartsOn: 1 });
  const startOfNextWeek = addWeeks(startOfThisWeek, 1);
  const plannedHours = project?.total_estimated_hours ?? (project?.tasks || []).reduce(
    (hours, task) => hours + Number(task.estimated_hours || 0), 0
  );

  let totalMs = 0;
  let weeklyMs = 0;
  let todayMs = 0;

  for (const event of events) {
    if (event.status === 'canceled') continue;
    const start = new Date(event.start_time);
    const end = new Date(event.end_time);
    if (end > start) {
      const durationMs = differenceInMilliseconds(end, start);
      totalMs += durationMs;

      if (start >= startOfThisWeek && start < startOfNextWeek) {
        weeklyMs += durationMs;
      }

      if (isSameDay(start, today)) {
        todayMs += durationMs;
      }
    }
    if (!event.actual_start_time || !event.actual_end_time) continue;
    const actualStart = new Date(event.actual_start_time);
    const actualEnd = new Date(event.actual_end_time);
    if (actualEnd > actualStart) {
      const day = last7DaysMap.get(format(actualStart, 'yyyy-MM-dd'));
      const seconds = event.work_log?.elapsed_seconds ?? differenceInMilliseconds(actualEnd, actualStart) / 1000;
      if (day) day.hours += seconds / 3600;
    }
  }

  return {
    plannedHours: Number(plannedHours),
    scheduledHours: totalMs / (1000 * 60 * 60),
    weeklyHours: weeklyMs / (1000 * 60 * 60),
    todayMinutes: todayMs / (1000 * 60),
    last7DaysData: Array.from(last7DaysMap.values()).map((d) => ({
      ...d,
      hours: parseFloat(d.hours.toFixed(1)),
    })),
  };
};

const InvestmentStats = ({ project }) => {
  const projectId = project?.id;
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const hasLoadedRef = useRef(false);

  const taskSignature = useMemo(() => {
    const tasks = Array.isArray(project?.tasks) ? project.tasks : [];
    return tasks
      .map(
        (task) =>
          `${task.id}:${task.status}:${task.estimated_hours ?? ''}:${(task.subtasks || [])
            .map((sub) => `${sub.id}:${sub.status}`)
            .join(',')}`
      )
      .join('|');
  }, [project?.tasks]);

  useEffect(() => {
    if (!projectId) return;
    let active = true;

    const fetchEvents = async () => {
      try {
        if (!hasLoadedRef.current) {
          setLoading(true);
        }
        setError(null);
        const response = await getProjectEvents(projectId);
        if (!active) return;
        if (response?.error) throw new Error(response.error);

        const rawEvents = Array.isArray(response?.data)
          ? response.data
          : Array.isArray(response?.events)
          ? response.events
          : Array.isArray(response)
          ? response
          : [];
        const calculatedMetrics = calculateInvestmentMetrics(rawEvents, project);
        setMetrics(calculatedMetrics);
        hasLoadedRef.current = true;
      } catch (err) {
        if (!active) return;
        setError('无法加载投入数据');
        console.error(err);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void fetchEvents();
    return () => {
      active = false;
    };
  }, [projectId, project?.total_estimated_hours, taskSignature, project]);

  return (
    <PanelSection title="投入统计">
      {loading ? (
        <div className="flex min-h-[160px] items-center justify-center">
          <LoadingSpinner size="sm" label="加载统计..." />
        </div>
      ) : error ? (
        <InlineNotice tone="error">{error}</InlineNotice>
      ) : !metrics ? (
        <div className="rounded-sm border border-dashed border-rule bg-paper-muted px-4 py-6 text-center text-xs text-ink-muted">
          暂无投入数据
        </div>
      ) : (
        <div className="space-y-5 font-sans">
          <div className="grid grid-cols-2 gap-4 border-b border-rule pb-4">
            <div>
              <p className="text-xs text-ink-muted">计划总工时</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {metrics.plannedHours.toFixed(1)}h
              </p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">已排入日程</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {metrics.scheduledHours.toFixed(1)}h
              </p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">本周安排</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-ink-body">
                {metrics.weeklyHours.toFixed(1)} 小时
              </p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">今日安排</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-ink-body">
                {metrics.todayMinutes.toFixed(0)} 分钟
              </p>
            </div>
          </div>

      <p className="text-xs text-ink-body">过去 7 天实际投入（小时）</p>
      <div className="h-40 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={metrics.last7DaysData}
                margin={{ top: 12, right: 8, left: -24, bottom: 0 }}
              >
                <CartesianGrid stroke="#E3DFD7" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#858078' }} stroke="#E3DFD7" />
                <YAxis tick={{ fontSize: 11, fill: '#858078' }} stroke="#E3DFD7" />
                <Tooltip
                  cursor={{ fill: '#F5F3EE' }}
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    border: '1px solid #E3DFD7',
                    borderRadius: '2px',
                    fontSize: '12px',
                    color: '#23211E',
                  }}
                  formatter={(value) => [`${value} 小时`, '投入']}
                />
                <Bar dataKey="hours" fill="#4E6E52" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </PanelSection>
  );
};

export default InvestmentStats;
