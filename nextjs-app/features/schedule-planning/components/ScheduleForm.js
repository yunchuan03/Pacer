'use client';

import { useEffect, useState } from 'react';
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
import { AgendaFilters } from './AgendaControls';
import AgendaList from './AgendaList';
import DayTimeline from './DayTimeline';
import ScheduleQuickAdd from './ScheduleQuickAdd';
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
  const [view, setView] = useState(() => requestedEvent || !isToday(currentDate) ? 'day' : 'focus');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(requestedEvent);
  const [library, setLibrary] = useState(false);
  const [picker, setPicker] = useState(false);
  const [notice, setNotice] = useState('');
  const setSidebar = useOptionalLayout()?.setRightSidebarContent;
  const dayKey = format(currentDate, 'yyyy-MM-dd');
  const showFocus = agenda.today;
  const mode = (view === 'focus' && !showFocus) || (view === 'plan' && agenda.past) ? 'day' : view;
  const rolling = planning?.plan?.enabled && !planning.plan.day.rest;
  const suggestions = planning?.plan?.day.blocks.length || 0;
  const fixable = planning?.plan?.firstBlocks.size || 0;
  const cannotFix = rolling && ((!fixable && !planning.plan.day.pendingHabit)
    || planning.plan.choices.some((row) => row.checked && !row.fixed && !row.assigned));
  const fixLabel = !fixable && planning?.plan?.day.pendingHabit ? '添加习惯'
    : fixable && suggestions > fixable ? (fixable === 1 ? '固定第一段' : '固定每项首段') : '固定当天安排';

  useEffect(() => {
    if (!library || !setSidebar) return;
    setSidebar({ component: TaskLibraryPane });
    return () => setSidebar(null);
  }, [library, setSidebar]);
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
    setView(next);
    setEditing(false);
    setLibrary(false);
    setFilter('all');
    setSelected(null);
    clearNotice();
  };
  const changeDate = (date) => {
    if (format(date, 'yyyy-MM-dd') === dayKey) return;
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
    if (saved) setNotice(date === dayKey ? '日程已保存。' : '日程已改期至 ' + date + '。');
    return saved;
  };
  const modes = [
    ...(showFocus ? [['focus', '专注']] : []),
    ['day', '全天'],
    ...(!agenda.past ? [['plan', '规划']] : []),
  ];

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
          <nav aria-label="日程视图" className="flex gap-3 sm:gap-6">
            {modes.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={mode === id} onClick={() => switchView(id)}
                className={cn('-mb-px min-h-12 min-w-11 border-b-2 text-sm transition-colors',
                  mode === id ? 'border-ink font-semibold text-ink' : 'border-transparent text-ink-body hover:text-ink')}>
                {label}
              </button>
            ))}
          </nav>
          <Button type="button" size="sm" variant="ghost" className="min-h-11 px-1.5 text-sm" aria-expanded={adding}
            aria-label={adding ? '收起添加' : '添加日程'} onClick={() => { setAdding(!adding); clearNotice(); }}>
            {adding ? <FiX aria-hidden="true" /> : <FiPlus aria-hidden="true" />}{adding ? '收起' : '添加'}
          </Button>
        </div>
      </header>

      {adding ? (
        <div className="border-b border-rule pt-4">
          <ScheduleQuickAdd autoFocus currentDate={currentDate} events={events} preference={preference} now={now}
            onCreate={schedule.createCustomEvent} onDateChange={changeDate} disabled={loading || busy}
            onCreated={() => { setAdding(false); setFilter('all'); }} />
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
        <InlineNotice tone="success" onDismiss={clearNotice}>{notice || placementNotice}</InlineNotice>
      ) : null}

      {loading ? <LoadingSpinner label="正在加载日程..." className="min-h-[180px]" /> : mode === 'focus' ? (
        <MobileTodayFocusBar forceVisible agenda={agenda} currentDate={currentDate} plan={planning?.plan} now={planning?.plan?.now || now}
          onStatusToggle={schedule.handleStatusToggle} onRoutes={() => switchView('plan')}
          isEventMutating={schedule.isEventMutating}
          disabled={busy || planning?.refreshing}
          onAdd={() => setAdding(true)} onIssues={() => { switchView('day'); setFilter('issues'); }}
          onReveal={(item) => reveal(item.block ? item.block.key + ':' + item.start : item.event.id)} />
      ) : mode === 'plan' ? (
        <div className="space-y-4 pt-4">
          <RollingPlan key={dayKey} planning={planning} disabled={busy}
            onDateChange={changeDate} onBudgetChange={schedule.handleBudgetChange}
            onRelease={schedule.handleDeleteEvent} onFix={schedule.handleFixBlocks}
            onFollow={(route) => { planning.chooseRoute(route); switchView('focus'); }}>
            <div className="flex flex-wrap gap-2">
              <Button type="button" className="min-h-11 flex-1 whitespace-nowrap" disabled={busy || planning?.refreshing || cannotFix}
                onClick={() => { clearNotice(); void schedule.handleGenerateDaily(); }}>
                {generating ? '排程中…' : rolling ? fixLabel : '生成日程'}
              </Button>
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
            <AgendaList agenda={agenda} schedule={schedule} filter={filter} selected={selected} onSelect={setSelected}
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
          <ScheduleWorkRecords events={events} />
        </div>
      )}
      {picker ? <ScheduleTaskPicker schedule={schedule} onClose={() => setPicker(false)} onAdded={(task) => {
        setPicker(false);
        setAdding(false);
        setFilter('all');
        setNotice('「' + task.title + '」已在日程中');
      }} /> : null}
    </div>
  );
}
