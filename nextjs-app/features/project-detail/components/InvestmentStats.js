'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { subDays, format, differenceInMilliseconds } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { PanelSection } from '@/components/layout/PanelSection';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { getProjectEvents } from '../services/projectDetailScheduleService';

export const calculateInvestmentMetrics = (events, project, today = new Date()) => {
  const last7DaysMap = new Map();
  for (let i = 6; i >= 0; i--) {
    const date = subDays(today, i);
    last7DaysMap.set(format(date, 'yyyy-MM-dd'), { day: format(date, 'EEE', { locale: zhCN }), completed: 0 });
  }

  const tasks = project?.tasks || [];
  const open = tasks.filter((task) => task.status !== 'completed')
    .flatMap((task) => task.subtasks?.length ? task.subtasks : [task])
    .filter((task) => task.status !== 'completed');
  const remaining = open.reduce((sum, task) =>
    sum + (task.remaining_minutes ?? Math.round((Number(task.estimated_hours) || 0) * 60)), 0);
  const unestimated = open.filter((task) => !task.remaining_minutes && !Number(task.estimated_hours)).length;
  const plannedHours = project?.total_estimated_hours ?? (project?.tasks || []).reduce(
    (hours, task) => hours + Number(task.estimated_hours || 0), 0
  );

  let historicalSeconds = 0;
  let scheduledMinutes = 0;
  for (const event of events) {
    if (event.status === 'canceled') continue;
    const start = new Date(event.start_time);
    const end = new Date(event.end_time);
    if (event.status === 'completed' && event.work_log?.completion !== 'segment' && Number.isFinite(+start)) {
      const day = last7DaysMap.get(format(start, 'yyyy-MM-dd'));
      if (day) day.completed += 1;
    } else if (event.status !== 'completed' && end > start && end > today) {
      scheduledMinutes += (end - Math.max(+today, +start)) / 60000;
    }
    const actual = event.actual_start_time && event.actual_end_time
      ? differenceInMilliseconds(new Date(event.actual_end_time), new Date(event.actual_start_time)) / 1000 : 0;
    historicalSeconds += Math.max(0, (event.work_log?.elapsed_seconds ?? actual) || 0);
  }

  return {
    plannedHours: Number(plannedHours), scheduledMinutes, remaining, unestimated, historicalSeconds,
    total: tasks.length, completed: tasks.filter((task) => task.status === 'completed').length,
    last7DaysData: Array.from(last7DaysMap.values()),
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
              <p className="text-xs text-ink-muted">任务完成</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {metrics.completed} / {metrics.total}
              </p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">预计剩余</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {metrics.remaining} 分钟
                {metrics.unestimated ? <span className="block text-xs">另有 {metrics.unestimated} 项未估时</span> : null}
              </p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">原始预估</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-ink-body">
                {metrics.plannedHours.toFixed(1)} 小时
              </p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">待办已排入</p>
              <p className="mt-1 font-mono text-base font-medium tabular-nums text-ink-body">
                {metrics.scheduledMinutes.toFixed(0)} 分钟
              </p>
            </div>
          </div>

          {metrics.historicalSeconds > 0 ? <p className="text-xs text-ink-body">
            历史工时 · {Math.floor(metrics.historicalSeconds / 60)} 分钟
          </p> : null}
          <p className="text-xs text-ink-body">过去 7 天完成的日程（项）</p>
          <div className="h-40 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={metrics.last7DaysData}
                margin={{ top: 12, right: 8, left: -24, bottom: 0 }}
              >
                <CartesianGrid stroke="#E3DFD7" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#858078' }} stroke="#E3DFD7" />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#858078' }} stroke="#E3DFD7" />
                <Tooltip
                  cursor={{ fill: '#F5F3EE' }}
                  contentStyle={{
                    backgroundColor: '#FCFBF8',
                    border: '1px solid #E3DFD7',
                    borderRadius: '2px',
                    fontSize: '12px',
                    color: '#23211E',
                  }}
                  formatter={(value) => [`${value} 项`, '已完成']}
                />
                <Bar dataKey="completed" fill="#4E6E52" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </PanelSection>
  );
};

export default InvestmentStats;
