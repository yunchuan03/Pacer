'use client';

import { useEffect, useRef, useState } from 'react';
import { addDays, addMinutes, format, isSameDay, isToday, startOfDay } from 'date-fns';
import { FiPlus } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { buildDateWithTime, toTimeInputValue } from '../utils/scheduleEventUtils';
import { findConflict, findOpenSlot } from '../utils/scheduleSlots';

const durations = [15, 30, 45, 60, 90, 120];

function readEntry(text, date) {
  const value = text.trim();
  const match = value.match(/^(\d{1,2}[:：]\d{2})(?:\s*[-–—~至]\s*(\d{1,2}[:：]\d{2}))?(?:\s+|$)(.*)$/);
  if (!match) return { title: value };
  const start = buildDateWithTime(date, match[1].replace('：', ':'));
  const end = match[2] && buildDateWithTime(date, match[2].replace('：', ':'));
  if (!start || (match[2] && (!end || end <= start))) {
    return { error: '请检查时间，例如 14:00-14:45 开会。' };
  }
  return { title: match[3].trim(), start, minutes: end ? (end - start) / 60000 : null };
}

export default function ScheduleQuickAdd({
  currentDate, events, preference, now, onCreate, onDateChange, disabled, onCreated, autoFocus = false,
  draft, workday,
}) {
  const input = useRef(null);
  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus]);
  const localDraft = useState('');
  const [text, setText] = draft || localDraft;
  const [manualStart, setManualStart] = useState(null);
  const [duration, setDuration] = useState(null);
  const [saving, setSaving] = useState(false);
  const entry = readEntry(text, currentDate);
  const minutes = duration ?? entry.minutes ?? 30;
  const options = { date: currentDate, events, preference, minutes, now, workday };
  const automatic = manualStart === null && !entry.start;
  const start = automatic ? findOpenSlot(options)?.start
    : manualStart === null ? entry.start : buildDateWithTime(currentDate, manualStart);
  const end = start && addMinutes(start, minutes);
  const nextDay = addDays(startOfDay(currentDate), 1);
  const conflict = findConflict(events, start, end);
  const alternative = conflict && findOpenSlot({ ...options, after: start });
  const error = entry.error || (!entry.title ? '请在时间后填写事项名称。'
    : !start ? (automatic ? '当天没有足够的空档，可缩短时长或手动选时间。' : '请选择开始时间。')
    : end > nextDay ? '结束时间超出当天，请缩短时长或提前开始。'
    : conflict ? '与「' + conflict.title + '」时间冲突。' : '');
  const reset = () => {
    setText('');
    setManualStart(null);
    setDuration(null);
  };
  const submit = async (event) => {
    event.preventDefault();
    if (saving || disabled || error) return;
    setSaving(true);
    try {
      const saved = await onCreate({
        title: entry.title, description: '', startTime: toTimeInputValue(start), endTime: toTimeInputValue(end),
        endsAtMidnight: !isSameDay(start, end),
      });
      if (saved !== false) {
        reset();
        onCreated?.();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} aria-label="快速添加日程" className="space-y-2">
      <div className="flex items-center gap-2">
        <Input
          ref={input}
          variant="boxed"
          aria-label="速记今日待办"
          maxLength={255}
          autoComplete="off"
          placeholder="添加事项，如 14:30 开会"
          value={text}
          disabled={saving}
          onChange={(event) => {
            const value = event.target.value;
            const parsed = readEntry(value, currentDate);
            if (!value.trim() || parsed.start?.getTime() !== entry.start?.getTime() || parsed.minutes !== entry.minutes) {
              setManualStart(null);
              setDuration(null);
            }
            setText(value);
          }}
          className="min-h-12 min-w-0 flex-1 rounded-xl bg-paper text-base sm:text-sm"
        />
        <Button type="submit" disabled={disabled || saving || Boolean(error)}
          className="min-h-12 shrink-0 rounded-xl px-4">
          <FiPlus aria-hidden="true" />{saving ? '保存中' : '记下'}
        </Button>
      </div>
      {text.trim() ? (
        <div className="space-y-1.5 rounded-xl border border-rule bg-paper-muted/40 p-2.5 text-xs text-ink-body">
          <div className="flex flex-wrap items-center gap-2">
            <label className="min-w-0 flex-1 basis-28">
              <span className="mb-1 block">{automatic ? '空档开始' : '开始'}</span>
              <Input type="time" variant="boxed" aria-label="速记开始时间" value={toTimeInputValue(start)}
                onChange={(event) => setManualStart(event.target.value)} disabled={saving}
                className="min-h-11 min-w-0 bg-paper px-2 tabular-nums" />
            </label>
            <label className="min-w-0 flex-1 basis-24">
              <span className="mb-1 block">时长</span>
              <Select variant="boxed" aria-label="速记时长" value={minutes} disabled={saving}
                onChange={(event) => setDuration(Number(event.target.value))} className="min-h-11 bg-paper px-2">
                {[...new Set([...durations, minutes])].sort((a, b) => a - b).map((value) => (
                  <option key={value} value={value}>{value} 分钟</option>
                ))}
              </Select>
            </label>
            <span aria-live="polite" className="min-w-12 self-end py-1 tabular-nums">
              结束<span className="mt-1 block text-sm font-medium text-ink">{end && end <= nextDay ? format(end, 'HH:mm') : '—'}</span>
            </span>
          </div>
          {error ? (
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span role="alert" className="break-words text-seal">{error}</span>
              {alternative ? (
                <Button type="button" size="sm" variant="secondary" className="min-h-11"
                  onClick={() => setManualStart(toTimeInputValue(alternative.start))}>
                  改到 {toTimeInputValue(alternative.start)}
                </Button>
              ) : automatic && !start && onDateChange && isToday(currentDate) ? (
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => onDateChange(nextDay)}>
                  查看明天空档
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
