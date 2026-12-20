'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { format, isToday, startOfDay } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { FiPlus, FiX } from 'react-icons/fi';

import { Button } from '@/components/ui/button';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { useOptionalLayout } from '@/context/LayoutContext';
import { cn } from '@/utils/cn';
import { PERIODS } from '../constants';
import useScheduleEvents from '../hooks/useScheduleEvents';
import useDayAgenda from '../hooks/useDayAgenda';
import { changeLabel } from '../utils/dayChange';
import DayChangeDialog from './DayChangeDialog';
import { AgendaFilters } from './AgendaControls';
import AgendaList from './AgendaList';
import DayTimeline from './DayTimeline';
import ScheduleQuickAdd from './ScheduleQuickAdd';
import ScheduleSuggestion from './ScheduleSuggestion';
import RollingPlan from './RollingPlan';
import DateNavigator from './DateNavigator';
import MobileTodayFocusBar from './MobileTodayFocusBar';
import PendingSection from './PendingSection';
import PeriodSection from './PeriodSection';
import ScheduleSummaryCards from './ScheduleSummaryCards';
import ScheduleTaskPicker from './ScheduleTaskPicker';
import TaskLibraryPane from './TaskLibraryPane';
import ScheduleWorkRecords from './ScheduleWorkRecords';

function PeriodEditor({ schedule, agenda, groups, filter }) {
  const common = {
    currentDate: schedule.currentDate,
    onStatusToggle: schedule.handleStatusToggle,
    onEdit: schedule.handleEditEvent,
    onDeleteEvent: schedule.handleDeleteEvent,
    onTimeChange: schedule.handleTimeChange,
    isEventMutating: schedule.isEventMutating,
  };
  return (
    <>
      {PERIODS.filter((label) => filter === 'all' || groups[label].length).map((label) => (
        <PeriodSection key={label} label={label} events={groups[label]} allEvents={schedule.events} {...common}
          preference={schedule.preference} agenda={agenda} onReschedule={schedule.handleReschedule}
          expanded={schedule.expandedPeriods?.[label] !== false} composerOpen={schedule.composerPeriod === label}
          onToggleExpand={schedule.handleToggleExpand} onToggleComposer={schedule.handleToggleComposer}
          onCreateCustomEvent={schedule.createCustomEvent} onDropTask={schedule.createTaskEvent}
          onMoveStep={filter === 'all' ? schedule.handleMoveStep : null} />
      ))}
      <PendingSection events={groups['待安排']} {...common} />
    </>
  );
}

export default function ScheduleForm({ mobile = false }) {
  const schedule = useScheduleEvents();
  const {
    currentDate, events, loading, busy, preference, planning, error, clearError, requestedEvent,
    phaseCompletedNotice, placementNotice, schedulingSummary, generating,
  } = schedule;
  const { agenda, filter, setFilter, groups, now } = useDayAgenda(events, currentDate, preference);
  const requestedProject = !requestedEvent ? schedule.requestedProject : null;
  const [destination, setDestination] = useState(requestedProject);
  const [view, setView] = useState(() => requestedEvent || !isToday(currentDate) ? 'day' : requestedProject ? 'plan' : 'focus');
  const [adding, setAdding] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const draft = useState('');
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(requestedEvent);
  const [library, setLibrary] = useState(false);
  const [picker, setPicker] = useState(false);
  const [notice, setNotice] = useState('');
  const setSidebar = useOptionalLayout()?.setRightSidebarContent;
  const dayKey = format(currentDate, 'yyyy-MM-dd');
  const stepGuides = useRef(new Map());
  const showFocus = agenda.today;
  const adaptive = showFocus && planning?.plan?.enabled;
  const change = adaptive && planning.plan.change;
  const mode = (view === 'focus' && !showFocus) || (view === 'plan' && agenda.past) ? 'day' : view;
  const rolling = planning?.plan?.enabled && !planning.plan.day.rest;
  const suggestions = planning?.plan?.day.blocks.length || 0;
  const fixable = planning?.plan?.firstBlocks.size || 0;
  const cannotFix = rolling && ((!fixable && !planning.plan.day.pendingHabit)
    || planning.plan.choices.some((row) => row.checked && !row.fixed && !row.assigned));
  const fixLabel = !fixable && planning?.plan?.day.pendingHabit ? '添加习惯'
    : fixable && suggestions > fixable ? (fixable === 1 ? '固定第一段' : '固定每项首段') : '固定当天安排';

  const returnToSchedule = useCallback(() => {
    setLibrary(false);
    setPicker(false);
    setAdding(false);
    setEditing(false);
    setFilter('all');
    setSelected(null);
    setView(showFocus ? 'focus' : 'day');
  }, [setFilter, showFocus]);
  useEffect(() => {
    if (!library || !setSidebar) return;
    setSidebar({ component: TaskLibraryPane, props: { onReturn: returnToSchedule } });
    return () => setSidebar(null);
  }, [library, setSidebar, returnToSchedule]);
  useEffect(() => {
    setDestination(requestedProject);
    if (requestedProject) setView('plan');
  }, [requestedProject]);
  useEffect(() => {
    if (requestedEvent) {
      setSelected(requestedEvent);
      setView('day');
    }
  }, [requestedEvent]);

  const clearNotice = () => {
    setNotice('');
    schedule.dismissPlacementNotice?.();
  };
  const switchView = (next) => {
    if (next !== 'plan') setDestination(null);
    setView(next);
    setEditing(false);
    setLibrary(false);
    setFilter('all');
    setSelected(null);
    clearNotice();
  };
  const changeDate = (date) => {
    if (format(date, 'yyyy-MM-dd') === dayKey) return;
    setDestination(null);
    if (mode !== 'plan' || date < startOfDay(now)) {
      setView(isToday(date) && !editing ? 'focus' : 'day');
    }
    setSelected(null);
    setNotice('');
    schedule.handleDateChange(date);
  };
  const reveal = (id) => {
    switchView('day');
    setSelected(id);
    window.requestAnimationFrame(() => document.getElementById('event-' + id)?.scrollIntoView?.({ block: 'nearest' }));
  };
  const openTasks = () => {
    clearError();
    if (!mobile && setSidebar && window.matchMedia?.('(min-width: 1024px)').matches) {
      setAdding(false);
      setView('day');
      setFilter('all');
      setLibrary(true);
      setEditing(true);
    } else setPicker(true);
  };
  const onEdit = async (event, updates, date) => {
    const saved = await schedule.handleEditEvent(event, updates, date);
    if (saved) {
      schedule.dismissPlacementNotice?.();
      setNotice(date === dayKey ? '日程已保存。' : '日程已改期至 ' + date + '。');
    }
    return saved;
  };
  const modes = [
    ...(showFocus ? [['focus', '现在']] : []),
    ['day', '全天'],
    ...(!agenda.past ? [['plan', '规划']] : []),
  ];
  const follow = (route) => { planning.chooseRoute(route); switchView('focus'); };
  const closeAdjustment = () => {
    planning.agent?.cancel();
    planning.agent?.setEditing(false);
    setAdjusting(false);
  };
  const finishAdjustment = () => {
    closeAdjustment();
    setAdding(false);
    switchView('focus');
  };
  const applyChange = (request) => {
    try {
      planning.adjust(request);
    } catch (problem) {
      if (adjusting) throw problem;
      planning.retry();
      setNotice(problem.message);
      return;
    }
    finishAdjustment();
  };
  const quickAdd = {
    draft, currentDate, events, preference, now, disabled: loading || busy,
    onCreate: schedule.createCustomEvent,
    onDateChange: (date) => { setAdding(true); changeDate(date); },
    onCreated: () => { setAdding(false); setFilter('all'); },
  };
  const suggestion = mode === 'focus' ? (
    <ScheduleSuggestion schedule={schedule} agenda={agenda} mobile={mobile} adding={adding} quickAdd={quickAdd} stepGuides={stepGuides}
      onFocus={() => switchView('focus')} onFollow={follow} onRoutes={() => switchView('plan')} onStart={applyChange}
      onDateChange={(date) => { changeDate(date); switchView('day'); }} />
  ) : null;

  return (
    <div className={cn('mx-auto w-full min-w-0', editing ? 'max-w-4xl' : 'max-w-3xl')}>
      <header>
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <h1 className="flex flex-wrap items-baseline gap-x-2 font-display text-xl font-semibold tracking-tight text-ink sm:text-3xl">
            {format(currentDate, 'M月d日')}
            <span className="font-sans text-xs font-normal tracking-normal text-ink-body sm:text-sm">
              {format(currentDate, 'EEE', { locale: zhCN })}
            </span>
          </h1>
          <DateNavigator currentDate={currentDate} onDateChange={changeDate} disabled={busy} />
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 border-b border-rule sm:mt-4">
          <nav aria-label="日程视图" className="flex gap-1 sm:gap-6">
            {modes.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={mode === id} onClick={() => switchView(id)}
                className={cn('-mb-px min-h-12 min-w-11 border-b-2 text-sm transition-colors',
                  mode === id ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-body hover:text-ink')}>
                {label}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-1 sm:gap-3">
            {adaptive ? <Button type="button" size="sm" variant="ghost" className="min-h-11 px-1 text-sm"
              disabled={busy || loading || planning.refreshing} aria-haspopup="dialog"
              onClick={() => { planning.agent?.cancel(); planning.agent?.setEditing(true); setAdjusting(true); }}>计划有变</Button> : null}
            <Button type="button" size="sm" variant="ghost" className="min-h-11 px-1 text-sm" aria-expanded={adding}
              aria-label={adding ? '收起添加' : '添加日程'} onClick={() => { setAdding(!adding); clearNotice(); }}>
              {adding ? <FiX aria-hidden="true" /> : <FiPlus aria-hidden="true" />}{adding ? '收起' : '添加'}
            </Button>
          </div>
        </div>
      </header>
      {adaptive && adjusting ? <DayChangeDialog key={dayKey} planning={planning} close={closeAdjustment}
        onApply={applyChange} onPlanned={finishAdjustment} /> : null}
      {adaptive && planning.agent?.thinking && !adjusting ? <p role="status" className="pt-2 text-center text-xs text-ink-body">AI 正在试排，当前安排可以照常使用</p> : null}
      {adaptive && planning.agent?.settings.enabled && planning.agent.automatic && planning.agent.failed && !adjusting ?
        <p role="status" className="pt-2 text-center text-xs text-ink-body">这次沿用原计划，可在「计划有变」里查看原因。</p> : null}
      {change && (!change.pause || agenda.open.length || mode !== 'focus') ? (
        <div className="flex items-center justify-between gap-2 border-b border-rule text-sm text-ink-body">
          <span role="status">{changeLabel(change)}</span>
          <button type="button" disabled={busy} className="min-h-11 min-w-11 shrink-0 text-moss"
            onClick={() => change.pause === 'pause' ? applyChange({ type: 'resume' }) : planning.undoChange()}>
            {change.pause === 'pause' ? '从现在继续' : '撤销'}
          </button>
        </div>
      ) : null}

      {adding ? (
        <div className="border-b border-rule pt-4">
          <ScheduleQuickAdd autoFocus {...quickAdd} />
          {!agenda.past ? <Button type="button" size="sm" variant="ghost" className="min-h-11 px-1" onClick={openTasks}>
            从任务库添加
          </Button> : <div className="h-4" />}
        </div>
      ) : null}
      {phaseCompletedNotice ? (
        <InlineNotice tone="success" onDismiss={schedule.dismissPhaseCompletedNotice}
          action={<Link href={(mobile ? '/m' : '') + '/projects/' + phaseCompletedNotice.projectId}
            className="text-xs font-medium text-ink underline underline-offset-2">进入下一阶段</Link>}>
          「{phaseCompletedNotice.phaseTitle}」的任务已全部完成
        </InlineNotice>
      ) : null}
      {error && !picker ? <InlineNotice tone="error" onDismiss={clearError}>{error}</InlineNotice> : null}
      {notice || placementNotice ? (
        <InlineNotice tone="success" onDismiss={clearNotice} action={schedule.undoMove
          ? <Button type="button" variant="ghost" className="min-h-12" disabled={busy} onClick={schedule.undoMove.run}>{schedule.undoMove.label}</Button>
          : null}>{placementNotice || notice}</InlineNotice>
      ) : null}

      {loading ? <LoadingSpinner label="正在加载日程..." className="min-h-[180px]" /> : mode === 'focus' ? (
        <MobileTodayFocusBar forceVisible agenda={agenda} currentDate={currentDate} plan={planning?.plan} now={planning?.plan?.now || now}
          stepGuides={stepGuides}
          onStatusToggle={schedule.handleStatusToggle} onRoutes={() => switchView('plan')} onPrioritize={applyChange}
          isEventMutating={schedule.isEventMutating}
          disabled={busy || planning?.refreshing}
          emptyState={suggestion} onIssues={() => { switchView('day'); setFilter('issues'); }} />
      ) : mode === 'plan' ? (
        <div className="space-y-4 pt-4">
          <RollingPlan key={dayKey + ':' + destination} planning={planning} disabled={busy} initialProject={destination}
            onViewDay={(date) => { changeDate(date); switchView('day'); }}
            onSchedule={async (task, slot) => {
              if (await schedule.createTaskEvent(task, null, slot)) {
                changeDate(slot.start);
                switchView('day');
              }
            }}
            onDateChange={changeDate} onBudgetChange={schedule.handleBudgetChange}
            onRelease={schedule.handleDeleteEvent} onFix={schedule.handleFixBlocks}
            onFollow={follow} collapseManual={showFocus && !agenda.open.length}>
            <div className="flex flex-wrap gap-2">
              {(!change?.pause && !change?.window && !change?.one) ? <Button type="button" className="min-h-11 flex-1 whitespace-nowrap" disabled={busy || planning?.refreshing || cannotFix}
                onClick={() => { clearNotice(); void schedule.handleGenerateDaily(); }}>
                {generating ? '排程中…' : rolling ? fixLabel : '生成日程'}
              </Button> : null}
              <Button type="button" variant="ghost" className="min-h-11 flex-1 whitespace-nowrap" onClick={openTasks}>
                从任务库添加
              </Button>
            </div>
          </RollingPlan>
          {schedulingSummary ? <ScheduleSummaryCards schedulingSummary={schedulingSummary} mobile={mobile} /> : null}
        </div>
      ) : (
        <div className="pt-2">
          {editing && events.length ? <DayTimeline agenda={agenda} currentDate={currentDate} now={now}
            onJump={(event) => reveal(event.id)} /> : null}
          {editing && events.length ? <AgendaFilters agenda={agenda} filter={filter}
            onChange={(value) => { setSelected(null); setFilter(value); }} /> : null}
          {!editing && (filter !== 'all' || events.length + suggestions > 4 || agenda.issues.size > 0) ? (
            <div className="flex justify-end">
              <select aria-label="筛选日程" value={filter} className="min-h-11 max-w-full bg-paper px-1 text-sm text-ink-body"
                onChange={(event) => { setSelected(null); setFilter(event.target.value); }}>
                <option value="all">全部安排</option>
                <option value="open">待办</option>
                <option value="issues">待调整 ({agenda.issues.size})</option>
                <option value="completed">已完成</option>
              </select>
            </div>
          ) : null}
          {editing ? <PeriodEditor schedule={schedule} agenda={agenda} groups={groups} filter={filter} /> : (
            <AgendaList agenda={agenda} schedule={schedule} filter={filter} selected={selected} onSelect={setSelected} now={now}
              onEdit={onEdit} mobile={mobile} onPlan={() => switchView('plan')} />
          )}
          {!mobile ? (
            <div className="flex flex-wrap items-center justify-end gap-2 py-2">
              {library ? <Button type="button" variant="ghost" size="sm" className="min-h-11"
                onClick={() => setLibrary(false)}>关闭任务库</Button> : null}
              <Button type="button" variant="ghost" size="sm" className="min-h-11"
                onClick={() => { setEditing(!editing); setLibrary(false); setSelected(null); }}>
                {editing ? '完成编辑' : '分时段编辑'}
              </Button>
            </div>
          ) : null}
          {editing ? <ScheduleWorkRecords events={events} /> : null}
        </div>
      )}
      {schedule.slotDialog}
      {picker ? <ScheduleTaskPicker schedule={schedule} onClose={() => setPicker(false)} onReturn={returnToSchedule} onAdded={(task, time) => {
        setPicker(false);
        setAdding(false);
        setFilter('all');
        setNotice(time ? '已安排「' + task.title + '」 · ' + time : '「' + task.title + '」已在日程中');
      }} /> : null}
    </div>
  );
}
