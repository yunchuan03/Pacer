'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDailyStats, recalculateDailyStats } from '@/services/statsService';
import { getCurrentUserId } from '@/services/userSession';
import { getCachedView, setCachedView } from '@/utils/viewCache';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button } from '@/components/ui/button';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { PanelSection } from '@/components/layout/PanelSection';

const OverloadColorScale = ({ level, text }) => (
  <div className="flex items-center gap-1.5">
    <div className={`h-3 w-3 rounded-sm border border-rule/60 ${level}`} />
    <span className="text-xs text-ink-muted">{text}</span>
  </div>
);

export default function OverloadInfo() {
  const cacheKey = `overload-stats:u${getCurrentUserId()}`;
  const cachedInitial = useMemo(() => getCachedView(cacheKey), [cacheKey]);
  const [historicalData, setHistoricalData] = useState(() => cachedInitial || []);
  const [loading, setLoading] = useState(() => !cachedInitial);
  const [error, setError] = useState(null);
  const hasDataRef = useRef(Array.isArray(historicalData) && historicalData.length > 0);
  hasDataRef.current = Array.isArray(historicalData) && historicalData.length > 0;

  const loadHistoricalOverload = useCallback(async ({ forceSpinner = false } = {}) => {
    const showSpinner = forceSpinner || !hasDataRef.current;
    try {
      if (showSpinner) {
        setLoading(true);
      }
      setError(null);

      const endDate = new Date();
      const startDate = new Date();
      startDate.setDate(endDate.getDate() - 90);

      const stats = await getDailyStats(
        startDate.toISOString().split('T')[0],
        endDate.toISOString().split('T')[0]
      );

      if (Array.isArray(stats) && stats.length === 0) {
        await recalculateDailyStats();
      }

      const refreshedStats =
        Array.isArray(stats) && stats.length > 0
          ? stats
          : await getDailyStats(
              startDate.toISOString().split('T')[0],
              endDate.toISOString().split('T')[0]
            );

      const formattedData = refreshedStats.map((stat) => ({
        date: stat.date,
        overloadIndex: stat.overload_index,
      }));
      setCachedView(cacheKey, formattedData);
      setHistoricalData(formattedData);
    } catch (err) {
      setError('加载工作节奏失败: ' + err.message);
    } finally {
      if (showSpinner) {
        setLoading(false);
      }
    }
  }, [cacheKey]);

  useEffect(() => {
    void loadHistoricalOverload();
  }, [loadHistoricalOverload]);

  const getOverloadColorClass = (index) => {
    if (index === null || index === undefined || index <= 0) return 'bg-paper-muted';
    if (index <= 40) return 'bg-moss/25';
    if (index <= 75) return 'bg-moss/50';
    if (index <= 100) return 'bg-moss/75';
    return 'bg-moss';
  };

  const HeatmapGrid = useMemo(() => {
    const dataMap = historicalData.reduce((acc, item) => {
      acc[item.date] = item.overloadIndex;
      return acc;
    }, {});

    const days = [];
    const today = new Date();
    const startDate = new Date();
    startDate.setDate(today.getDate() - 90);

    for (let i = 0; i <= 90; i++) {
      const day = new Date(startDate);
      day.setDate(startDate.getDate() + i);
      days.push(day);
    }

    return (
      <div className="grid grid-cols-7 gap-1.5" style={{ direction: 'ltr' }}>
        {days.map((day) => {
          const dateString = day.toISOString().split('T')[0];
          const overloadIndex = dataMap[dateString];
          const colorClass = getOverloadColorClass(overloadIndex);

          const title = `日期: ${dateString}\n指数: ${
            overloadIndex !== undefined ? overloadIndex.toFixed(2) : '无数据'
          }`;

          return (
            <div key={dateString} className="aspect-square w-full">
              <div
                className={`h-full w-full rounded-sm border border-rule/40 ${colorClass} transition-colors duration-200`}
                title={title}
              />
            </div>
          );
        })}
      </div>
    );
  }, [historicalData]);

  if (loading) {
    return (
      <PanelSection title="工作节奏">
        <LoadingSpinner size="sm" label="正在加载工作节奏..." />
      </PanelSection>
    );
  }

  return (
    <PanelSection title="工作节奏">
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span className="font-sans tabular-nums">过去 91 天</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => loadHistoricalOverload({ forceSpinner: true })}
          disabled={loading}
        >
          刷新
        </Button>
      </div>

      {error ? (
        <InlineNotice tone="error">{error}</InlineNotice>
      ) : (
        <div className="space-y-4">
          {HeatmapGrid}
          <div className="border-t border-rule pt-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-ink-muted">强度</span>
              <OverloadColorScale level="bg-paper-muted" text="空闲" />
              <OverloadColorScale level="bg-moss/25" text="轻松" />
              <OverloadColorScale level="bg-moss/50" text="均衡" />
              <OverloadColorScale level="bg-moss/75" text="专注" />
              <OverloadColorScale level="bg-moss" text="高强度" />
            </div>
          </div>
        </div>
      )}
    </PanelSection>
  );
}
