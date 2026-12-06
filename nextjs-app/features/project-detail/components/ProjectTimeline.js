'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { PanelSection } from '@/components/layout/PanelSection';
import { getProjectTimeline } from '@/services/planningService';

const formatDate = (dateString) => {
  if (!dateString) return '未设置';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '未设置';
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
};

const ProjectTimeline = ({ project }) => {
  const { start_date, end_date, id: projectId } = project;
  const [timelineData, setTimelineData] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;

    const loadTimeline = async () => {
      setLoading(true);
      const { data, error } = await getProjectTimeline(14);
      if (!active) return;

      if (error) {
        setTimelineData([]);
        setLoading(false);
        return;
      }

      const timeline = Array.isArray(data?.timeline) ? data.timeline : [];
      setTimelineData(
        timeline.filter(
          (item) =>
            item.primary_project_id === projectId ||
            item.supporting_project_ids?.includes(projectId)
        )
      );
      setLoading(false);
    };

    if (projectId) {
      void loadTimeline();
    }

    return () => {
      active = false;
    };
  }, [projectId]);

  const startDate = start_date ? new Date(start_date) : null;
  const endDate = end_date ? new Date(end_date) : null;
  const today = new Date();

  let progressPercentage = 0;
  let remainingDays = null;

  if (startDate && endDate && endDate > startDate) {
    const totalDuration = endDate.getTime() - startDate.getTime();
    if (totalDuration > 0) {
      const elapsedDuration = today.getTime() - startDate.getTime();
      progressPercentage = Math.max(0, Math.min(100, (elapsedDuration / totalDuration) * 100));

      const remainingDuration = endDate.getTime() - today.getTime();
      if (remainingDuration > 0) {
        remainingDays = Math.ceil(remainingDuration / (1000 * 60 * 60 * 24));
      }
    }
  }

  const nextFocusedDays = useMemo(() => timelineData.slice(0, 4), [timelineData]);

  return (
    <PanelSection title="项目时间线">
      <div className="min-w-0 space-y-4 font-sans text-sm text-ink-body">
        <div className="space-y-2">
          <div className="flex items-center justify-between font-sans text-xs tabular-nums text-ink-muted">
            <span>开始 {formatDate(start_date)}</span>
            {remainingDays !== null ? (
              <span className="font-medium text-moss">
                剩余 {remainingDays} 天
              </span>
            ) : null}
            <span>截止 {formatDate(end_date)}</span>
          </div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-paper-muted">
            <div
              style={{ width: `${progressPercentage}%` }}
              className="rounded-full bg-moss transition-all"
            />
          </div>
        </div>

        <div className="space-y-2 border-t border-rule pt-3">
          <div className="flex items-center justify-between text-xs tracking-[0.04em] text-ink-muted">
            <span>未来 14 天焦点</span>
            <span className="font-sans tabular-nums">
              {loading ? '加载中' : `${timelineData.length} 天命中`}
            </span>
          </div>
          {nextFocusedDays.length > 0 ? (
            <div className="divide-y divide-rule">
              {nextFocusedDays.map((item) => (
                <Link
                  key={item.date}
                  href={`/schedule?date=${item.date}`}
                  className="flex items-center justify-between rounded-md px-1.5 py-2 transition-colors hover:bg-paper-muted/60"
                >
                  <span className="font-sans text-sm tabular-nums text-ink">
                    {formatDate(item.date)}
                  </span>
                  <span className="font-sans text-xs tabular-nums text-ink-muted">
                    {item.allocated_hours}h · 余量 {item.remaining_capacity_hours}h
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-xs leading-5 text-ink-muted">
              当前项目暂未进入未来 14 天的主推时间线。
            </p>
          )}
        </div>
      </div>
    </PanelSection>
  );
};

export default ProjectTimeline;
