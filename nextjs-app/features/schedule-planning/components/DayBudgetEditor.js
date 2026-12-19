'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function DayBudgetEditor({ preference, disabled, onSave, onCancel, onReset, weekly = false }) {
  const window = preference.flexible_window;
  const slots = preference.work_slots || [];
  const [start, setStart] = useState(() =>
    (window?.start_time || slots.map((slot) => slot.start_time).sort()[0] || '09:00').slice(0, 5));
  const [end, setEnd] = useState(() =>
    (window?.end_time || slots.map((slot) => slot.end_time).sort().at(-1) || '18:00').slice(0, 5));
  const [hours, setHours] = useState(preference.max_daily_hours || (weekly ? 6 : 2));
  const valid = Boolean(start && end && end > start && Number(hours) > 0 && Number(hours) <= 24);
  const save = (value) => onSave({ start_time: start, end_time: end, max_daily_hours: value });

  return (
    <form className="space-y-2 rounded-lg border border-rule bg-paper p-3 text-xs text-ink-body"
      onSubmit={(event) => { event.preventDefault(); if (valid) void save(Number(hours)); }}>
      <p>{weekly ? '每周按总时长安排，原有分段会保留。' : '只改这一天，其他日期照常安排。'}休息时间和已有日程会自动避开。</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-24">工作上限（小时）
          <Input type="number" min="0.25" max="24" step="0.25" value={hours} variant="boxed"
            onChange={(event) => setHours(event.target.value)} className="mt-1 min-h-11 min-w-0 px-2" disabled={disabled} />
        </label>
        <label className="min-w-0 flex-1 basis-24">最早开始
          <Input type="time" value={start} variant="boxed" className="mt-1 min-h-11 min-w-0 px-2"
            onChange={(event) => setStart(event.target.value)} disabled={disabled} />
        </label>
        <label className="min-w-0 flex-1 basis-24">最晚结束
          <Input type="time" value={end} variant="boxed" className="mt-1 min-h-11 min-w-0 px-2"
            onChange={(event) => setEnd(event.target.value)} disabled={disabled} />
        </label>
      </div>
      {!valid ? <p role="alert" className="text-seal">请填写有效时长，结束时间须晚于开始时间。</p> : null}
      <div className="flex flex-wrap items-center gap-1">
        <Button type="submit" size="sm" disabled={disabled || !valid} className="min-h-11">
          {weekly ? '保存弹性安排' : '应用到这一天'}
        </Button>
        {!weekly ? <Button type="button" size="sm" variant="ghost" className="min-h-11"
          disabled={disabled || !start || !end || end <= start} onClick={() => save(0)}>这天休息</Button> : null}
        {onReset ? <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onReset} className="min-h-11">
          {weekly ? '恢复分时段' : '恢复每周设置'}
        </Button> : null}
        {onCancel ? <Button type="button" size="sm" variant="ghost" className="ml-auto min-h-11"
          disabled={disabled} onClick={onCancel}>取消</Button> : null}
      </div>
    </form>
  );
}
