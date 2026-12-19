'use client';

import { useState } from 'react';
import { format, isSameDay } from 'date-fns';
import { FiChevronDown, FiLock } from 'react-icons/fi';
import { cn } from '@/utils/cn';
import { changeTodayTasks, duration, finishTime } from '../utils/taskForecast';

function TaskTiming({ row, now }) {
  const { finish, task, fixed, reservation, today, assigned, target, blocked, checked } = row;
  const start = fixed ? reservation.from : today[0]?.start;
  const end = fixed ? reservation.to : today[0]?.end;
  const count = today.length + (fixed ? 1 : 0);
  const late = finish && task.end_date && format(finish - 1, 'yyyy-MM-dd') > task.end_date;
  const range = !checked ? '还需 ' + duration(row.remaining) : !start ? '今天没有空档' : count > 1 ? format(start, 'HH:mm') + ' 起，分 ' + count + ' 段'
    : format(start, 'HH:mm') + (finish === end ? ' 开始' : '–' + format(end, 'HH:mm'));
  return (
    <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs leading-5 tabular-nums text-ink-body sm:text-[13px]">
      <span>{range}</span>
      <span className={cn(checked && 'font-medium text-moss', late && 'text-seal')}>
        {blocked ? '等待前置任务' : finish ? '预计' + finishTime(finish, now) + ' 完成' : '剩余工作还没排完'}
        {late ? '（超出截止日）' : ''}
      </span>
      {!fixed && assigned > 0 && assigned < target ? <span className="text-ochre">今天只能排 {duration(assigned)}</span> : null}
    </span>
  );
}

function TodayDuration({ row, title, day, disabled, onChange }) {
  const limit = Math.min(row.remaining, day.available - day.planned + row.assigned);
  const longest = limit < row.remaining ? Math.min(limit, row.remaining - 15) : limit;
  const options = new Set([row.target]);
  if (longest >= 15) options.add(longest);
  for (let n = 15; n < longest; n += n < 60 ? 15 : 30) {
    if (row.remaining - n >= 15) options.add(n);
  }
  const values = [...options].sort((a, b) => a - b);
  if (values.length === 1) return <span className="text-xs text-ink-body">{duration(row.target)}</span>;
  return (
    <label className="relative flex min-h-11 shrink-0 items-center gap-1 rounded-md text-[13px] font-medium text-slate-ink focus-within:ring-2 focus-within:ring-moss">
      <span>{duration(row.target)}</span><FiChevronDown aria-hidden="true" />
      <select className="absolute inset-0 w-full cursor-pointer opacity-0" disabled={disabled}
        aria-label={'今天为「' + title + '」安排多久'} value={row.target}
        onChange={(event) => onChange(Number(event.target.value))}>
        {values.map((value) => <option key={value} value={value}>{duration(value)}</option>)}
      </select>
    </label>
  );
}

function SelectionSummary({ chosen, now, available }) {
  if (!chosen.length) return '勾选想做的任务，查看时间安排。';
  if (chosen.some((row) => !row.fixed && !row.assigned)) {
    return '有任务今天排不下，可以缩短其他任务或调整工作量。';
  }
  const last = Math.max(...chosen.map((row) => row.today.at(-1)?.end ?? row.reservation.to));
  if (chosen.length === 1) {
    const [row] = chosen;
    if (row.today.length + Number(Boolean(row.fixed)) > 1 && row.finish !== last) {
      return '这项任务今天排到 ' + format(last, 'HH:mm');
    }
    return available >= 15 ? '今天还可安排 ' + duration(available) : '今天已排满';
  }
  const finish = chosen.every((row) => row.finish) ? Math.max(...chosen.map((row) => row.finish)) : null;
  return (
    <>
      {!finish || !isSameDay(finish, now) ? <span className="block">所选任务今天排到 {format(last, 'HH:mm')}</span> : null}
      <span className="block text-sm font-medium text-ink">
        {finish ? chosen.length + ' 项预计' + finishTime(finish, now) + ' 全部完成' : '部分任务还没排完，暂时无法估算完成时间'}
      </span>
    </>
  );
}

export default function TodayTaskChoices({ rows, plan, chooseTasks, disabled }) {
  const [expanded, setExpanded] = useState(false);
  const [initialOrder] = useState(() => new Map(rows.map((row, index) => [row.key, index])));
  const chosen = rows.filter((row) => row.checked);
  const available = plan.day.available - plan.day.planned;
  const names = new Set();
  const duplicates = new Set();
  for (const { task } of rows) {
    if (names.has(task.title)) duplicates.add(task.title);
    names.add(task.title);
  }
  // Keep the list still while editing, even if the proposed running order changes.
  const ordered = [...rows].sort((a, b) => (initialOrder.get(a.key) ?? Infinity) - (initialOrder.get(b.key) ?? Infinity));
  const visible = expanded ? ordered : ordered.slice(0, 3);
  const hidden = chosen.length - visible.filter((row) => row.checked).length;
  return (
    <section aria-label="今天准备做什么" className="min-w-0">
      <ul className="divide-y divide-rule">
        {visible.map((row) => {
          const { task, key, checked, fixed } = row;
          const title = duplicates.has(task.title) && task.project_name ? task.title + ' · ' + task.project_name : task.title;
          const change = (minutes) => chooseTasks(changeTodayTasks(rows, key, minutes));
          const desired = row.remaining <= 90 ? row.remaining : 60;
          const fits = Math.min(desired, available);
          const suggested = fits < 15 ? desired : fits === row.remaining ? fits : Math.max(15, Math.min(fits, row.remaining - 15));
          return (
            <li key={key} className="flex items-center gap-2 py-1">
              <label className={cn('flex min-h-14 min-w-0 flex-1 items-start gap-3 py-2', !fixed && 'cursor-pointer')}>
                {fixed ? <FiLock className="mt-1 size-4 shrink-0 text-ink-muted" aria-label="已固定" />
                  : <input type="checkbox" checked={checked} aria-label={title} disabled={disabled}
                    className="mt-0.5 size-[18px] shrink-0 rounded accent-moss"
                    onChange={() => change(checked ? 0 : suggested)} />}
                <span className="min-w-0">
                  <span className="block break-words text-[15px] font-medium leading-5 text-ink sm:text-base">{title}</span>
                  <TaskTiming row={row} now={plan.now} />
                </span>
              </label>
              {fixed ? <span className="text-xs text-ink-body">已固定</span> : checked ? (
                <TodayDuration row={row} title={title} day={plan.day} disabled={disabled} onChange={change} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {rows.length > 3 ? <button type="button" className="min-h-11 text-xs text-slate-ink"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起任务' : '查看其余 ' + (rows.length - 3) + ' 项' + (hidden ? '（已选 ' + hidden + ' 项）' : '')}
      </button> : null}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 border-t border-rule text-xs leading-5">
        <p aria-live="polite" className="py-2 text-ink-body">
          <SelectionSummary chosen={chosen} available={available} now={plan.now} />
        </p>
        {plan.todayTasks ? <button type="button" className="min-h-11 text-slate-ink" disabled={disabled}
          onClick={() => chooseTasks(null)}>恢复推荐</button> : null}
      </div>
    </section>
  );
}
