'use client';

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { FiChevronDown, FiSliders } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';
import { duration, finishTime } from '../utils/taskForecast';
import { placementOptions, slotLabel } from '../utils/placementOptions';
import RoutePicker from './RoutePicker';
import TodayTaskChoices from './TodayTaskChoices';
import DayBudgetEditor from './DayBudgetEditor';

function Week({ plan, onDateChange, disabled }) {
  const peak = Math.max(60, ...plan.week.map((day) => day.fixed + day.available));
  return (
    <div role="group" aria-label="七天工作量" className="grid grid-cols-7 gap-0.5 sm:gap-1.5">
      {plan.week.map((day) => {
        const selected = plan.day.key === day.key;
        const total = day.fixed + day.planned;
        const label = day.rest && !total ? '休息' : duration(total);
        return (
          <button key={day.key} type="button" disabled={disabled} onClick={() => onDateChange(day.date)}
            aria-pressed={selected} aria-label={format(day.date, 'M月d日') + ' ' + label}
            className={cn('flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border px-0.5 py-1 text-xs tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-moss',
              selected ? 'border-ink bg-ink text-paper' : 'border-transparent text-ink-body hover:bg-paper-muted')}>
            <span className="flex flex-wrap justify-center gap-x-1">
              <span>{day.key === plan.days[0].key ? '今' : format(day.date, 'EEEEE', { locale: zhCN })}</span>
              <span>{format(day.date, 'd')}</span>
            </span>
            <span className={cn('flex h-1.5 w-4/5 overflow-hidden rounded-full', selected ? 'bg-paper/20' : 'bg-rule/70')}>
              <span className={selected ? 'bg-paper' : 'bg-slate-ink'} style={{ width: day.fixed / peak * 100 + '%' }} />
              <span className={selected ? 'bg-ochre' : 'bg-moss'} style={{ width: day.planned / peak * 100 + '%' }} />
            </span>
            <span className="text-[11px]">{day.rest && !total ? '休' : total ? (total < 60 ? total + 'm' : +(total / 60).toFixed(1) + 'h') : '—'}</span>
          </button>
        );
      })}
    </div>
  );
}

function ProjectBreakdown({ plan, disabled, onRelease, children }) {
  const risk = plan.projects.filter((item) => item.shortfall || item.blocked || item.unplaced).length;
  return (
    <details className="group border-t border-rule text-xs leading-5 text-ink-body">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 font-medium">
        <span>{children ? '一周安排与项目进度' : '项目进度与截止日'}</span>
        {plan.releasable.length ? <span>可解除固定 {plan.releasable.length} 项</span> : null}
        {risk ? <span className="text-seal">{risk} 个需关注</span> : null}
        <FiChevronDown aria-hidden="true" className="ml-auto group-open:rotate-180" />
      </summary>
      {children}
      {plan.releasable.map((event) => (
        <div key={event.id} className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="min-w-0 flex-1 break-words">{format(new Date(event.start_time), 'HH:mm')} · {event.title}</span>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 px-1" disabled={disabled}
            aria-label={'解除固定「' + event.title + '」'} onClick={() => onRelease(event, true)}>解除固定</Button>
        </div>
      ))}
      <ul className="divide-y divide-rule">
        {plan.projects.map((project) => (
          <li key={project.id} className="space-y-0.5 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <strong className="break-words text-sm text-ink">{project.name}</strong>
              <span>{project.due ? project.due + ' 截止' : '无截止日 · 优先安排在接下来 7 天'}</span>
            </div>
            <p>
              {project.finish ? (project.hasOutline ? '已展开任务预计' : '预计') + finishTime(project.finish, plan.now) + ' 完成 · ' : ''}
              {project.spent > 0 ? '历史记录 ' + duration(project.spent) + ' · ' : ''}
              还需 {duration(project.remaining)} · 已固定 {duration(project.booked)} · 本日弹性 {duration(project.byDate.get(plan.day.key) || 0)}
            </p>
            {project.shortfall ? <p className="text-seal">
              {project.due < plan.days[0].key ? '已过截止日' : '截止前还差 ' + duration(project.shortfall)}
              {project.late ? '，其中 ' + duration(project.late) + ' 安排在截止后' : ''}
            </p> : null}
            {project.blocked ? <p className="text-ochre">{duration(project.blocked)} 等待前置任务完成，暂未分配。</p> : null}
            {project.unplaced ? <p className="text-seal">还有 {duration(project.unplaced)} 未找到空档。</p> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function PlanBlocks({ plan, onFix, locked, picking }) {
  const [expanded, setExpanded] = useState(false);
  const { day, firstBlocks } = plan;
  const items = expanded ? day.blocks : day.blocks.slice(0, 2);
  return (
    <div className="text-xs text-ink-body">
      {!plan.change?.window && !plan.change?.one ? <p className="pb-1 pt-0.5 leading-5">{plan.protectedDeadline ? '为赶上截止日，部分任务已提前。' : ''}固定当天安排时，每项任务先排一段。</p> : null}
      <ul className="divide-y divide-rule">
        {items.map((block) => {
          const { task } = block;
          const finish = plan.forecasts.get(block.key)?.finish;
          const canFix = firstBlocks.get(block.key) === block;
          return (
            <li key={block.key + '-' + block.start} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <div className="min-w-0 flex-1 basis-40 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-mono font-medium tabular-nums text-moss">{format(block.start, 'HH:mm')}–{format(block.end, 'HH:mm')}</span>
                  <strong className="break-words text-sm font-medium text-ink">{task.title}</strong>
                </div>
                <div className="break-words leading-5">
                  {task.project_name}
                  {finish && !picking ? <span> · 预计{finishTime(finish, plan.now)} 完成</span> : null}
                  {task.end_date ? <span className="whitespace-nowrap"> · {task.end_date.slice(5).replace('-', '/')} 截止</span> : null}
                </div>
              </div>
              {plan.change?.window || plan.change?.one ? null : canFix ? <div className="ml-auto flex gap-1">
                <Button type="button" disabled={locked} size="sm" variant="secondary" className="min-h-11 px-2.5"
                  aria-label={'固定「' + task.title + '」'} onClick={() => onFix(block)}>固定</Button>
              </div> : <span className="ml-auto">{block.reservation?.to <= +plan.now ? '请先调整原日程' : '前一段结束后可固定'}</span>}
            </li>
          );
        })}
      </ul>
      {day.blocks.length > 2 ? <Button type="button" size="sm" variant="ghost" className="min-h-11 w-full"
        aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        {expanded ? '收起' : '查看其余 ' + (day.blocks.length - 2) + ' 段'}
      </Button> : null}
    </div>
  );
}

export default function RollingPlan({
  planning, disabled, onBudgetChange, onDateChange, onFix, onRelease, onFollow,
  initialProject, onViewDay, onSchedule, collapseManual, children,
}) {
  const [editing, setEditing] = useState(false);
  const [showSlots, setShowSlots] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [destination, setDestination] = useState(initialProject || null);
  const [preview, setPreview] = useState(null);
  const plan = planning?.plan;
  const routes = useMemo(() => plan?.compareRoutes(destination) ?? [], [plan, destination]);
  if (!plan) return <>{planning?.error ? (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-body">
      <span>弹性计划暂不可用，已有日程可以正常使用。</span>
      <Button type="button" size="sm" variant="ghost" onClick={planning.retry}>重试</Button>
    </div>
  ) : null}{children}</>;
  const { day, enabled, choices: rows } = plan;
  if (destination && !routes.some((route) => route.preferred)) {
    const tasks = plan.inputs.tasks.filter((task) => task.project_id === destination);
    const blocked = tasks.find((task) => task.blocking_tasks?.length);
    const booked = [...plan.forecasts.values()].find((row) => row.task.project_id === destination && row.reservation);
    const next = plan.days.flatMap((date) => date.blocks).find((block) => block.task.project_id === destination);
    const start = booked?.reservation?.from ?? next?.start;
    const manual = !enabled && tasks.map((task) => ({
      task, slot: placementOptions(plan.inputs, { task, now: plan.now, date: day.date, days: plan.days })[0],
    })).filter((item) => item.slot).sort((a, b) => a.slot.start - b.slot.start)[0];
    const reason = !tasks.length ? '这个项目暂时没有可排的任务。'
      : blocked && tasks.every((task) => task.blocking_tasks?.length) ? '先完成「' + blocked.blocking_tasks[0] + '」，再做「' + blocked.title + '」。'
      : manual ? '仅安排这一次 · ' + manual.task.title
      : start ? (booked?.task.title || next.task.title) + ' · ' + finishTime(start, plan.now)
      : '今天没有合适的空档。';
    return <section aria-label="项目路线" className="space-y-3 py-6 text-center">
      <h2 className="break-words text-xl font-semibold">{tasks[0]?.project_name || '项目路线'}</h2>
      <p className="break-words text-sm text-ink-body">{reason}</p>
      {manual ? <Button className="min-h-12" disabled={disabled || planning.refreshing}
        onClick={() => onSchedule(manual.task, manual.slot)}>
        {manual.slot.shortMinutes ? '先做 ' + manual.slot.shortMinutes + ' 分钟' : '安排'} · {slotLabel(manual.slot, plan.now)}
      </Button> : start ? <Button className="min-h-12" onClick={() => onViewDay(new Date(start))}>查看对应安排</Button> : null}
      <Button variant="ghost" className="min-h-12" onClick={() => setDestination(null)}>查看全部安排</Button>
    </section>;
  }
  const destinations = new Set(rows.filter((row) => !row.fixed).map((row) => row.task.project_id));
  const navigating = routes.length > 0;
  const picking = rows.length > 0;
  const manual = !navigating || customizing;
  const folded = collapseManual && !picking && !day.blocks.length && (day.rest || !enabled);
  const custom = Boolean(day.weekly?.date_overrides?.[day.key]);
  const locked = disabled || planning.refreshing;
  const selected = routes.find((option) => option.key === preview) || routes.find((option) => option.preferred)
    || routes.find((option) => option.active) || routes[0];
  const overview = !manual && selected
    ? { ...plan, week: selected.week, projects: [...selected.projects.values()] }
    : plan;
  const week = <Week plan={overview} onDateChange={onDateChange} disabled={disabled} />;
  const save = async (budget) => {
    if (await onBudgetChange(budget)) setEditing(false);
  };
  return (
    <section aria-label="弹性计划" className="min-w-0 space-y-2 rounded-xl border border-rule bg-paper px-3 pb-1 pt-2 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-ink">
          {navigating && !manual ? (plan.route ? '今日路线' : '今天想推进到哪一步？') : '弹性计划'}
          {!picking ? <span className="text-xs font-normal text-ink-body">
            {custom ? '单日调整 · ' : ''}{day.rest ? '休息日' : '建议 ' + duration(day.planned) + ' / 可用 ' + duration(day.available)}
          </span> : null}
        </h2>
        <Button type="button" variant="ghost" size="sm" className="min-h-11 px-1.5" disabled={locked}
          aria-expanded={editing} onClick={() => setEditing((value) => !value)}>
          <FiSliders aria-hidden="true" />调整工作量
        </Button>
      </div>
      {editing ? <DayBudgetEditor preference={day.preference ?? {}} disabled={locked} onSave={save}
        onCancel={() => setEditing(false)} onReset={custom ? () => save(null) : null} /> : null}
      {navigating && !customizing ? <>
        {destinations.size > 2 ? (
          <select className="min-h-11 max-w-full rounded-md border border-rule bg-paper px-2 text-sm text-ink-body"
            aria-label="想优先推进的项目" value={destinations.has(destination) ? destination : ''} disabled={locked}
            onChange={(event) => { setDestination(Number(event.target.value) || null); setPreview(null); }}>
            <option value="">选择其他目标</option>
            {plan.projects.filter(({ id }) => destinations.has(id)).map((project) =>
              <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        ) : null}
        <RoutePicker options={routes} selected={selected} onPreview={setPreview} disabled={locked} onFollow={onFollow} />
      </> : null}
      {navigating ? (
        <button type="button" className="flex min-h-11 w-full items-center justify-between border-t border-rule text-xs font-medium text-ink-body"
          aria-expanded={customizing} onClick={() => setCustomizing(!customizing)}>
          {customizing ? '返回选路线' : '微调任务与固定时段'}
          <FiChevronDown aria-hidden="true" className={cn(customizing && 'rotate-180')} />
        </button>
      ) : null}
      {manual ? <>
        {picking ? <TodayTaskChoices rows={rows} plan={plan} chooseTasks={planning.chooseTasks} disabled={locked} /> : null}
        {picking && day.blocks.length ? (
          <button type="button" className="flex min-h-11 w-full items-center justify-between border-t border-rule text-xs font-medium text-ink-body"
            aria-expanded={showSlots} onClick={() => setShowSlots(!showSlots)}>
            {showSlots ? '收起时段' : '查看今天的时段'} · {day.blocks.length} 段
            <FiChevronDown aria-hidden="true" className={cn(showSlots && 'rotate-180')} />
          </button>
        ) : null}
        {day.blocks.length && (!picking || showSlots) ? (
          <PlanBlocks plan={plan} onFix={onFix} locked={locked} picking={picking} />
        ) : null}
        {!picking && !day.blocks.length ? (
          <p className="pb-2 text-xs leading-5 text-ink-body">
            {!enabled ? '智能安排已关闭，可在每日偏好中开启。' : day.rest ? '这天保留给休息，需要工作时可单独调整。'
              : !plan.projects.length ? '有进行中的项目任务后，会按截止日分配每天的工作量。'
              : day.available < 15 ? '这天没有剩余空档，未固定的任务会另找时间。'
              : plan.projects.some((project) => project.blocked) ? '有任务在等待前置任务完成，详情见项目进度。' : '这天没有额外的项目任务。'}
          </p>
        ) : null}
        {folded ? <button type="button" aria-expanded={showSlots}
          className="flex min-h-12 w-full items-center justify-between border-t border-rule text-sm text-ink-body"
          onClick={() => setShowSlots(!showSlots)}>手动安排<FiChevronDown aria-hidden="true" className={cn(showSlots && 'rotate-180')} />
        </button> : null}
        {!folded || showSlots ? <div className="pb-2">{children}</div> : null}
      </> : null}
      {!picking ? week : null}
      {plan.projects.length ? (
        <ProjectBreakdown plan={overview} disabled={locked} onRelease={onRelease}>
          {picking ? week : null}
        </ProjectBreakdown>
      ) : null}
    </section>
  );
}
