'use client';

import { TaskLaunchActions } from '@/components/tasks/TaskLaunchLink';
import Link from 'next/link';

import React, { useEffect, useMemo, useState } from 'react';
import { addDays, format, isToday } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import {
  FiCheck,
  FiCheckCircle,
  FiChevronLeft,
  FiChevronRight,
  FiList,
  FiPause,
  FiPlay,
  FiPlus,
  FiRefreshCw,
  FiTrash2,
} from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { PERIODS, TASK_LIBRARY_REFRESH_EVENT } from '@/features/schedule-planning/constants';
import LiveStopwatch from '@/features/schedule-planning/components/LiveStopwatch';
import ScheduleSummaryCards from '@/features/schedule-planning/components/ScheduleSummaryCards';
import ScheduleWorkRecords, { ScheduleContinuationNotice } from '@/features/schedule-planning/components/ScheduleWorkRecords';
import ScheduleTaskWorkActions, { canFinishTaskWork } from '@/features/schedule-planning/components/ScheduleTaskWorkActions';
import useScheduleEvents from '@/features/schedule-planning/hooks/useScheduleEvents';
import useUnscheduledTasks from '@/features/schedule-planning/hooks/useUnscheduledTasks';
import {
  getDefaultPeriod,
  getValidDate,
  isCompletedEvent,
  isInProgressEvent,
  toTimeInputValue,
} from '@/features/schedule-planning/utils/scheduleEventUtils';
import { flattenSchedulableItems } from '@/features/schedule-planning/utils/scheduleTaskQuickAdd';
import { StatusBadge } from '@/components/ui/StatusBadge';
import MobileBottomSheet from '../components/MobileBottomSheet';
import MobileEventEditorSheet from '../components/MobileEventEditorSheet';
import { triggerHaptic } from '@/services/nativeBridge';
import { cn } from '@/utils/cn';

export default function MobileTodayView() {
  const {
    clearError,
    continuationNotice,
    dismissContinuationNotice,
    createCustomEvent,
    createTaskEvent,
    currentDate,
    error,
    events,
    groupedEvents,
    handleContinueEvent,
    handleDateChange,
    handleDeleteEvent,
    handleEditEvent,
    handleFinishSegment,
    handleGenerateDaily,
    handlePauseEvent,
    handleStatusToggle,
    isEventMutating,
    loading,
    phaseCompletedNotice,
    dismissPhaseCompletedNotice,
    schedulingSummary,
  } = useScheduleEvents();

  const {
    tasks: unscheduledTasks,
    loading: tasksLoading,
    refetch: refetchTasks,
  } = useUnscheduledTasks();

  const schedulableItems = useMemo(
    () => flattenSchedulableItems(unscheduledTasks),
    [unscheduledTasks]
  );
  const readyItems = schedulableItems.filter((item) => !item.blocking_tasks?.length);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onRefresh = () => void refetchTasks?.();
    window.addEventListener(TASK_LIBRARY_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(TASK_LIBRARY_REFRESH_EVENT, onRefresh);
  }, [refetchTasks]);

  const [quickTitle, setQuickTitle] = useState('');
  const [submittingQuick, setSubmittingQuick] = useState(false);
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState(() => getDefaultPeriod(new Date()));
  const [addingTaskId, setAddingTaskId] = useState(null);
  const [actionNotice, setActionNotice] = useState('');
  const [editingEvent, setEditingEvent] = useState(null);
  const [pausedEventId, setPausedEventId] = useState(null);

  const activeEvent = useMemo(
    () => events.find((item) => isInProgressEvent(item)) || null,
    [events]
  );

  const nextPendingEvent = useMemo(
    () => events.find((item) => item.status === 'pending') || null,
    [events]
  );

  const completedCount = useMemo(
    () => events.filter((item) => isCompletedEvent(item)).length,
    [events]
  );

  const pausedEvent = events.find((item) => item.id === pausedEventId && item.status === 'pending');
  const targetEvent = activeEvent || pausedEvent || nextPendingEvent;
  const isTargetMutating = targetEvent ? Boolean(isEventMutating?.(targetEvent.id)) : false;
  const canResume = targetEvent?.status === 'pending' && Boolean(
    pausedEvent || getValidDate(targetEvent.actual_start_time)
  );

  const handlePauseFocus = async () => {
    setPausedEventId(activeEvent.id);
    if (await handlePauseEvent(activeEvent)) void triggerHaptic('light');
  };

  const handleSaveEvent = async (updates, date) => {
    const saved = await handleEditEvent(editingEvent, updates, date);
    if (!saved) throw new Error('保存日程失败，请重试。');
    setActionNotice(
      date === format(currentDate, 'yyyy-MM-dd') ? '日程已保存。' : `日程已改期至 ${date}。`
    );
  };

  const handleQuickCapture = async (event) => {
    event.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed || submittingQuick) {
      return;
    }
    setSubmittingQuick(true);
    try {
      const periodLabel = getDefaultPeriod(currentDate || new Date());
      const ok = await createCustomEvent({
        title: trimmed,
        description: '',
        startTime: '',
        endTime: '',
        periodLabel,
      });
      if (ok !== false) {
        setQuickTitle('');
        setActionNotice(`已加入${periodLabel}日程：「${trimmed}」`);
        void triggerHaptic('light');
      }
    } finally {
      setSubmittingQuick(false);
    }
  };

  const handlePickUnscheduledTask = async (task, overridePeriod = null) => {
    if (!task || addingTaskId) {
      return;
    }
    const targetPeriod = overridePeriod || selectedPeriod;
    setAddingTaskId(`${task.kind || 'task'}:${task.id}`);
    try {
      setActionNotice('');
      if (!(await createTaskEvent(task, targetPeriod))) {
        return;
      }
      setActionNotice(`「${task.title}」已在日程中`);
      setTaskSheetOpen(false);
    } finally {
      setAddingTaskId(null);
    }
  };

  const openTaskSheet = () => {
    setSelectedPeriod(getDefaultPeriod(currentDate || new Date()));
    setTaskSheetOpen(true);
    void refetchTasks();
  };

  const allSections = [...PERIODS, '待安排'];

  return (
    <div className="space-y-4">
      {/* 日期切换栏 */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-semibold tracking-tight text-ink">
            {format(currentDate, 'M月d日 EEEE', { locale: zhCN })}
          </h1>
          <p className="mt-0.5 font-mono text-xs tabular-nums text-ink-muted">
            已完成 {completedCount} / {events.length} 项
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="前一天"
            onClick={() => handleDateChange(addDays(currentDate, -1))}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-rule bg-paper text-ink hover:bg-paper-muted"
          >
            <FiChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          {!isToday(currentDate) ? (
            <button
              type="button"
              onClick={() => handleDateChange(new Date())}
              className="flex h-10 items-center rounded-lg border border-rule bg-paper px-2.5 text-xs font-medium text-ink hover:bg-paper-muted"
            >
              今天
            </button>
          ) : null}
          <button
            type="button"
            aria-label="后一天"
            onClick={() => handleDateChange(addDays(currentDate, 1))}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-rule bg-paper text-ink hover:bg-paper-muted"
          >
            <FiChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 今日主焦点打卡卡 */}
      <section
        aria-label="当前专注打卡"
        className={cn(
          'rounded-2xl border p-4 transition-colors',
          activeEvent
            ? 'border-seal/35 bg-seal-soft/50'
            : 'border-rule bg-paper-muted/55'
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                'h-2 w-2 rounded-full',
                activeEvent ? 'animate-pulse bg-seal' : 'bg-moss'
              )}
            />
            <span className="text-xs font-semibold tracking-[0.03em] text-ink">
              {activeEvent ? '正在专注计时' : canResume ? '已暂停' : '下一件待办'}
            </span>
          </div>
          {activeEvent ? (
            <LiveStopwatch startTime={activeEvent.actual_start_time} workLog={activeEvent.work_log}
              className="rounded-md border border-seal/30 bg-paper px-2.5 py-0.5 font-mono text-sm font-semibold tabular-nums text-seal" />
          ) : null}
        </div>

        {targetEvent ? (
          <div className="mt-3 space-y-3">
            <div>
              {toTimeInputValue(targetEvent.start_time) ? (
                <p className="font-mono text-xs tabular-nums text-ink-muted">
                  {toTimeInputValue(targetEvent.start_time)} – {toTimeInputValue(targetEvent.end_time)}
                </p>
              ) : null}
              <h2 className="mt-0.5 break-words font-display text-lg font-semibold leading-snug text-ink">
                {targetEvent.title}
              </h2>
              <TaskLaunchActions link={targetEvent.launch_link} />
            </div>

            {canFinishTaskWork(targetEvent) && handleFinishSegment ? (
              <ScheduleTaskWorkActions event={targetEvent} mobile disabled={isTargetMutating}
                onPause={handlePauseFocus} onFinishSegment={handleFinishSegment} onStatusToggle={handleStatusToggle} />
            ) : <div className={cn('grid gap-2', activeEvent && 'grid-cols-2')}>
              {activeEvent ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isTargetMutating}
                  onClick={() => void handlePauseFocus()}
                  className="min-h-[46px] gap-2 rounded-xl"
                >
                  <FiPause className="h-4 w-4" aria-hidden="true" />
                  暂停
                </Button>
              ) : null}
              <Button
                type="button"
                variant="primary"
                disabled={isTargetMutating}
                onClick={() => {
                  void triggerHaptic(activeEvent ? 'success' : 'medium');
                  handleStatusToggle(targetEvent);
                }}
                className={cn(
                  'min-h-[46px] gap-2 rounded-xl text-sm font-medium',
                  activeEvent
                    ? 'border-moss bg-moss text-paper hover:bg-moss/90'
                    : 'border-seal bg-seal text-paper hover:bg-seal/90'
                )}
              >
                {activeEvent ? (
                  <>
                    <FiCheckCircle className="h-4 w-4" aria-hidden="true" />
                    <span>完成打卡</span>
                  </>
                ) : (
                  <>
                    <FiPlay className="h-4 w-4" aria-hidden="true" />
                    <span>{canResume ? '恢复计时' : '开始计时'}</span>
                  </>
                )}
              </Button>
            </div>}
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-rule bg-paper px-3.5 py-3 text-center text-xs text-ink-muted">
            这一天还没有待办安排，可以速记一条或点下方「智能排程」。
          </p>
        )}
      </section>

      {/* 速记输入框 + 两个高频排程入口 */}
      <div className="space-y-2.5">
        <form onSubmit={handleQuickCapture} className="flex items-center gap-2">
          <Input
            type="text"
            variant="boxed"
            aria-label="速记一条今日待办"
            value={quickTitle}
            onChange={(event) => setQuickTitle(event.target.value)}
            placeholder="速记一条今日待办…"
            className="min-h-[44px] flex-1 rounded-xl bg-paper text-sm"
            disabled={submittingQuick}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={submittingQuick || !quickTitle.trim()}
            className="min-h-[44px] shrink-0 gap-1 rounded-xl px-4 text-sm"
          >
            <FiPlus className="h-4 w-4" aria-hidden="true" />
            <span>记下</span>
          </Button>
        </form>

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={loading}
            onClick={() => handleGenerateDaily()}
            className="min-h-[42px] gap-1.5 rounded-xl text-xs"
          >
            <FiRefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>智能生成日程</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={openTaskSheet}
            className="min-h-[42px] gap-1.5 rounded-xl text-xs"
          >
            <FiList className="h-3.5 w-3.5" aria-hidden="true" />
            <span>从任务库添加 ({readyItems.length} 项可排)</span>
          </Button>
        </div>
      </div>

      {/* 来自项目的待排任务建议区：主动识别进行中项目的下一步任务与逾期回流任务 */}
      {schedulingSummary ? <ScheduleSummaryCards schedulingSummary={schedulingSummary} mobile /> : null}
      <ScheduleContinuationNotice event={continuationNotice} mobile onDismiss={dismissContinuationNotice} />
      <ScheduleWorkRecords events={events} />

      {readyItems.length > 0 ? (
        <section
          aria-label="项目待办建议"
          className="space-y-2.5 rounded-2xl border border-rule bg-paper-muted/35 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-ink">来自项目的待排任务</span>
              <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                {readyItems.length} 项可排
              </span>
            </div>
            {readyItems.length > 3 ? (
              <button
                type="button"
                onClick={openTaskSheet}
                className="text-xs font-medium text-slate-ink underline underline-offset-2"
              >
                查看全部
              </button>
            ) : null}
          </div>
          <ul className="space-y-2">
            {readyItems.slice(0, 3).map((item) => {
              const itemKey = `${item.kind || 'task'}:${item.id}`;
              const defaultPeriod = getDefaultPeriod(currentDate || new Date());
              const isAdding = addingTaskId === itemKey;
              return (
                <li
                  key={itemKey}
                  className="flex items-center justify-between gap-2.5 rounded-xl border border-rule bg-paper px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="break-words text-sm font-medium text-ink">{item.title}</p>
                      {item.is_overdue_scheduled ? (
                        <StatusBadge tone="ochre">逾期回流</StatusBadge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      {item.project_name ? `${item.project_name} · ` : ''}
                      {item.phase_title ? `${item.phase_title} · ` : ''}
                      约 {item.estimated_hours || 1}h
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(addingTaskId)}
                    onClick={() => void handlePickUnscheduledTask(item, defaultPeriod)}
                    className="min-h-[34px] shrink-0 rounded-lg px-2.5 text-xs"
                  >
                    {isAdding ? '排入中…' : `排入${defaultPeriod}`}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {phaseCompletedNotice ? (
        <InlineNotice
          tone="success"
          onDismiss={dismissPhaseCompletedNotice}
          action={
            <Link
              href={`/m/projects/${phaseCompletedNotice.projectId}`}
              className="text-xs font-medium text-ink underline underline-offset-2"
            >
              进入下一阶段
            </Link>
          }
          className="text-xs"
        >
          「{phaseCompletedNotice.phaseTitle}」任务已全部完成！
        </InlineNotice>
      ) : null}

      {error ? (
        <InlineNotice tone="error" onDismiss={clearError} className="text-xs">
          {error}
        </InlineNotice>
      ) : null}

      {actionNotice ? (
        <InlineNotice tone="success" onDismiss={() => setActionNotice('')} className="text-xs">
          {actionNotice}
        </InlineNotice>
      ) : null}

      {/* 分时段日程列表 */}
      {loading ? (
        <LoadingSpinner label="正在加载今日日程..." className="min-h-[180px]" />
      ) : (
        <div className="space-y-4">
          {allSections.map((section) => {
            const list = groupedEvents[section] || [];
            if (section === '待安排' && list.length === 0) {
              return null;
            }
            return (
              <section key={section} className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-xs font-semibold tracking-[0.04em] text-ink-muted">
                    {section}
                  </h3>
                  <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                    {list.length} 项
                  </span>
                </div>

                {list.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-rule/80 px-3 py-2.5 text-xs text-ink-muted">
                    暂无安排
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {list.map((item) => {
                      const completed = isCompletedEvent(item);
                      const inProgress = isInProgressEvent(item);
                      const canceled = item.status === 'canceled';
                      const recorded = item.work_log?.completion;
                      const usesWorkActions = canFinishTaskWork(item) && handleFinishSegment;
                      const busy = Boolean(isEventMutating?.(item.id));
                      const startStr = toTimeInputValue(item.start_time);
                      const endStr = toTimeInputValue(item.end_time);

                      return (
                        <li
                          key={item.id}
                          id={`event-${item.id}`}
                          tabIndex={-1}
                          className={cn(
                            'flex scroll-mt-6 flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors focus:bg-ochre-soft/50',
                            inProgress
                              ? 'border-seal/40 bg-seal-soft/35'
                              : completed
                                ? 'border-rule/70 bg-paper-muted/40'
                                : 'border-rule bg-paper'
                          )}
                        >
                          {recorded || usesWorkActions ? null : <button
                            type="button"
                            disabled={busy || canceled}
                            onClick={() => handleStatusToggle(item)}
                            aria-label={
                              canceled ? `已取消「${item.title}」` : completed
                                ? `重开「${item.title}」`
                                : inProgress
                                  ? `完成「${item.title}」`
                                  : `开始「${item.title}」`
                            }
                            className={cn(
                              'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors',
                              completed
                                ? 'border-moss bg-moss text-paper'
                                : inProgress
                                  ? 'border-seal bg-seal text-paper'
                                  : 'border-rule bg-paper-muted/50 text-ink-muted hover:border-ink'
                            )}
                          >
                            {completed ? (
                              <FiCheck className="h-4 w-4" aria-hidden="true" />
                            ) : inProgress ? (
                              <FiCheckCircle className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <FiPlay className="h-3.5 w-3.5 translate-x-[1px]" aria-hidden="true" />
                            )}
                          </button>}

                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setEditingEvent(item)}
                              aria-label={`编辑日程「${item.title}」`}
                              className="block min-h-11 w-full rounded text-left"
                            >
                              <span
                                className={cn(
                                  'block break-words text-sm font-medium leading-snug',
                                  completed ? 'text-ink-muted line-through' : 'text-ink'
                                )}
                              >
                                {item.title}
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                                {startStr ? (
                                  <span className="font-mono tabular-nums">
                                    {startStr}–{endStr}
                                  </span>
                                ) : null}
                                <span>
                                  {recorded === 'segment' ? '本段已结束' : canceled ? '已取消' : completed ? '已完成' : inProgress ? '进行中' : '待开始'}
                                </span>
                                {item.project_name && !item.project_id ? <span>{item.project_name}</span> : null}
                              </span>
                            </button>
                            {item.project_id && item.project_name ? (
                              <Link
                                href={`/m/projects/${item.project_id}`}
                                className="inline-block rounded border border-rule bg-paper-muted/70 px-1.5 py-0.5 text-[10px] text-ink-body"
                              >
                                {item.project_name}
                              </Link>
                            ) : null}
                          </div>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteEvent(item)}
                            aria-label={`删除「${item.title}」`}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-seal-soft hover:text-seal"
                          >
                            <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                          {recorded === 'segment' || (usesWorkActions && item.id !== targetEvent?.id) ? (
                            <div className="basis-full">
                              <ScheduleTaskWorkActions event={item} mobile disabled={busy} onPause={handlePauseEvent}
                                onFinishSegment={handleFinishSegment} onStatusToggle={handleStatusToggle} onContinue={handleContinueEvent} />
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {editingEvent ? (
        <MobileEventEditorSheet
          key={editingEvent.id}
          event={editingEvent}
          currentDate={currentDate}
          onClose={() => setEditingEvent(null)}
          onSave={handleSaveEvent}
        />
      ) : null}

      {/* 从任务库选任务加入今日日程的底部抽屉 */}
      <MobileBottomSheet
        open={taskSheetOpen}
        title="从任务库添加到日程"
        subtitle="选择放入时段，点击任务即可排入"
        onClose={() => setTaskSheetOpen(false)}
      >
        <div className="space-y-3">
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-rule bg-paper-muted/60 p-1">
            {PERIODS.map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => setSelectedPeriod(period)}
                className={cn(
                  'min-h-[38px] rounded-lg text-xs font-medium transition-colors',
                  selectedPeriod === period
                    ? 'bg-paper text-ink shadow-sm'
                    : 'text-ink-muted hover:text-ink'
                )}
              >
                {period}
              </button>
            ))}
          </div>

          {tasksLoading ? (
            <LoadingSpinner label="正在加载待排任务..." className="min-h-[120px]" />
          ) : schedulableItems.length === 0 ? (
            <div className="space-y-2 rounded-xl border border-dashed border-rule px-4 py-6 text-center text-xs text-ink-muted">
              <p>当前没有待安排的项目任务。</p>
              <p>请确认项目处于「进行中」状态，或前往项目详情展开下一阶段。</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {schedulableItems.map((task) => {
                const itemKey = `${task.kind || 'task'}:${task.id}`;
                return (
                  <li
                    key={itemKey}
                    className="flex items-center justify-between gap-3 rounded-xl border border-rule bg-paper p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="break-words text-sm font-medium text-ink">{task.title}</p>
                        {task.kind === 'subtask' ? (
                          <StatusBadge tone="neutral">子任务</StatusBadge>
                        ) : null}
                        {task.is_overdue_scheduled ? (
                          <StatusBadge tone="ochre">逾期回流</StatusBadge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        {task.project_name ? `${task.project_name} · ` : ''}
                        {task.phase_title ? `${task.phase_title} · ` : ''}
                        约 {task.estimated_hours || 1}h
                      </p>
                      {task.blocking_tasks?.length ? (
                        <p className="mt-1 text-xs text-ink-body">等待 {task.blocking_tasks.join('、')}</p>
                      ) : null}
                    </div>
                    {task.blocking_tasks?.length ? null : <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={addingTaskId === itemKey}
                      onClick={() => void handlePickUnscheduledTask(task)}
                      className="min-h-[38px] shrink-0 rounded-lg px-3 text-xs"
                    >
                      {addingTaskId === itemKey ? '加入中…' : `加入${selectedPeriod}`}
                    </Button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </MobileBottomSheet>
    </div>
  );
}
