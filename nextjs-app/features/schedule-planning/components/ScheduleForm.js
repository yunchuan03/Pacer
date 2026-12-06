'use client';

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { zhCN } from 'date-fns/locale';

import WorkspaceHeader from '@/components/layout/WorkspaceHeader';
import { Button } from '@/components/ui/button';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { StatusBadge } from '@/components/ui/StatusBadge';

import { PERIODS, TASK_LIBRARY_REFRESH_EVENT } from '../constants';
import useScheduleEvents from '../hooks/useScheduleEvents';
import useUnscheduledTasks from '../hooks/useUnscheduledTasks';
import { getDefaultPeriod } from '../utils/scheduleEventUtils';
import { flattenSchedulableItems } from '../utils/scheduleTaskQuickAdd';
import DateNavigator from './DateNavigator';
import MobileTodayFocusBar from './MobileTodayFocusBar';
import PendingSection from './PendingSection';
import PeriodSection from './PeriodSection';
import ScheduleSummaryCards from './ScheduleSummaryCards';
import ScheduleWorkRecords, { ScheduleContinuationNotice } from './ScheduleWorkRecords';

export default function ScheduleForm() {
  const {
    clearError,
    composerPeriod,
    continuationNotice,
    createCustomEvent,
    createTaskEvent,
    currentDate,
    dismissContinuationNotice,
    dismissPhaseCompletedNotice,
    error,
    eventStats,
    events,
    expandedPeriods,
    groupedEvents,
    handleContinueEvent,
    handleDateChange,
    handleDeleteEvent,
    handleEditEvent,
    handleFinishSegment,
    handleGenerateDaily,
    handleMoveStep,
    handlePauseEvent,
    handleStatusToggle,
    handleTimeChange,
    handleToggleComposer,
    handleToggleExpand,
    isEventMutating,
    loading,
    phaseCompletedNotice,
    schedulingSummary,
  } = useScheduleEvents();

  const { tasks: unscheduledTasks, refetch: refetchUnscheduledTasks } = useUnscheduledTasks();
  const schedulableItems = useMemo(
    () => flattenSchedulableItems(unscheduledTasks).filter((item) => !item.blocking_tasks?.length),
    [unscheduledTasks]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleRefresh = () => void refetchUnscheduledTasks?.();
    window.addEventListener(TASK_LIBRARY_REFRESH_EVENT, handleRefresh);
    return () => window.removeEventListener(TASK_LIBRARY_REFRESH_EVENT, handleRefresh);
  }, [refetchUnscheduledTasks]);

  const defaultPeriod = getDefaultPeriod(currentDate || new Date());
  const suggestedProjectItems = useMemo(() => {
    if (schedulableItems.length === 0) return [];
    const overdueItems = schedulableItems.filter((item) => item.is_overdue_scheduled);
    if (events.length === 0) return schedulableItems.slice(0, 4);
    if (overdueItems.length > 0) return overdueItems.slice(0, 3);
    return [];
  }, [events.length, schedulableItems]);

  const headerActions = (
    <div className="flex items-center gap-3">
      <Button
        type="button"
        variant="primary"
        size="md"
        onClick={() => handleGenerateDaily()}
        disabled={loading}
      >
        生成日程
      </Button>
      <DateNavigator currentDate={currentDate} onDateChange={handleDateChange} />
    </div>
  );

  return (
    <div className="flex flex-col space-y-6">
      <WorkspaceHeader
        eyebrow="每日日程"
        title={format(currentDate, 'M月d日 EEEE', { locale: zhCN })}
        actions={headerActions}
      />

      <MobileTodayFocusBar
        events={events}
        currentDate={currentDate}
        onStatusToggle={handleStatusToggle}
        onPause={handlePauseEvent}
        onFinishSegment={handleFinishSegment}
        onCreateCustomEvent={createCustomEvent}
        isEventMutating={isEventMutating}
      />

      <ScheduleSummaryCards events={eventStats} schedulingSummary={schedulingSummary} />
      <ScheduleContinuationNotice event={continuationNotice} onDismiss={dismissContinuationNotice} />
      <ScheduleWorkRecords events={events} />

      {phaseCompletedNotice ? (
        <InlineNotice
          tone="success"
          onDismiss={dismissPhaseCompletedNotice}
          action={
            <Link
              href={`/projects/${phaseCompletedNotice.projectId}`}
              className="text-xs font-medium text-ink underline underline-offset-2"
            >
              前往展开下一阶段
            </Link>
          }
        >
          「{phaseCompletedNotice.phaseTitle}」的所有任务已全部完成！
        </InlineNotice>
      ) : null}

      {suggestedProjectItems.length > 0 ? (
        <section
          aria-label="来自项目的待排建议"
          className="space-y-3 rounded-lg border border-rule bg-paper-muted/35 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-ink">
                {events.length === 0
                  ? '已从进行中项目识别出可排程任务'
                  : '有往期未完成的项目任务已自动回流'}
              </p>
              <p className="text-xs text-ink-muted">
                可点选加入{defaultPeriod}。
              </p>
            </div>
          </div>
          <ul className="space-y-2">
            {suggestedProjectItems.map((item) => (
              <li
                key={`${item.kind || 'task'}:${item.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium text-ink">{item.title}</span>
                    {item.project_name ? (
                      <StatusBadge tone="neutral">{item.project_name}</StatusBadge>
                    ) : null}
                    {item.is_overdue_scheduled ? (
                      <StatusBadge tone="ochre">逾期回流</StatusBadge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {item.phase_title ? `${item.phase_title} · ` : ''}
                    预计 {item.estimated_hours || 1} 小时
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void createTaskEvent(item, defaultPeriod)}
                >
                  排入{defaultPeriod}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {error ? (
        <InlineNotice tone="error" onDismiss={clearError}>
          {error}
        </InlineNotice>
      ) : null}

      {loading ? (
        <LoadingSpinner label="正在加载日程..." className="min-h-[220px]" />
      ) : (
        <div className="space-y-2">
          {PERIODS.map((label) => (
            <PeriodSection
              key={label}
              label={label}
              events={groupedEvents[label]}
              currentDate={currentDate}
              expanded={expandedPeriods[label]}
              composerOpen={composerPeriod === label}
              onToggleExpand={handleToggleExpand}
              onToggleComposer={handleToggleComposer}
              onCreateCustomEvent={createCustomEvent}
              onDropTask={createTaskEvent}
              onStatusToggle={handleStatusToggle}
              onPause={handlePauseEvent}
              onFinishSegment={handleFinishSegment}
              onContinue={handleContinueEvent}
              onEdit={handleEditEvent}
              onDeleteEvent={handleDeleteEvent}
              onMoveStep={handleMoveStep}
              onTimeChange={handleTimeChange}
              isEventMutating={isEventMutating}
            />
          ))}
          <PendingSection
            events={groupedEvents['待安排']}
            currentDate={currentDate}
            isEventMutating={isEventMutating}
            onStatusToggle={handleStatusToggle}
            onPause={handlePauseEvent}
            onFinishSegment={handleFinishSegment}
            onContinue={handleContinueEvent}
            onEdit={handleEditEvent}
            onDeleteEvent={handleDeleteEvent}
            onTimeChange={handleTimeChange}
          />
        </div>
      )}
    </div>
  );
}
