'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  buildDateWithTime,
  toTimeInputValue,
} from '../utils/scheduleEventUtils';
import { findConflict, findOpenSlot } from '../utils/scheduleSlots';

export default function TemporaryEventComposer({
  periodLabel,
  allEvents = [],
  preference,
  targetDate,
  onCancel,
  onCreate,
}) {
  const [slot] = useState(() =>
    findOpenSlot({ date: targetDate, events: allEvents, period: periodLabel, preference }));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startTime, setStartTime] = useState(toTimeInputValue(slot?.start));
  const [endTime, setEndTime] = useState(toTimeInputValue(slot?.end));

  const [saving, setSaving] = useState(false);
  const conflict = findConflict(allEvents, buildDateWithTime(targetDate, startTime), buildDateWithTime(targetDate, endTime));
  const error = startTime && endTime && endTime <= startTime ? '结束时间须晚于开始时间。'
    : conflict ? `与「${conflict.title}」时间冲突，请选择其他时间。` : '';

  const handleSubmit = async (submitEvent) => {
    submitEvent.preventDefault();
    if (error || saving || !title.trim()) return;
    setSaving(true);
    try {
      await onCreate({ title, description, startTime, endTime, periodLabel });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-sm border border-dashed border-rule bg-paper-muted/60 px-4 py-4"
    >
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr),112px,112px,auto]">
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="临时事项"
          aria-label="临时事项"
          maxLength={255}
          variant="underline"
          required
        />
        <Input
          type="time"
          aria-label="开始时间"
          value={startTime}
          onChange={(event) => setStartTime(event.target.value)}
          variant="underline"
          className="font-mono tabular-nums"
          required
        />
        <Input
          type="time"
          aria-label="结束时间"
          value={endTime}
          onChange={(event) => setEndTime(event.target.value)}
          variant="underline"
          className="font-mono tabular-nums"
          required
        />
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button type="submit" variant="primary" size="sm" disabled={saving || !title.trim() || Boolean(error)}>
            保存
          </Button>
        </div>
      </div>
      <Input
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="备注（可选）"
        aria-label="备注（可选）"
        variant="underline"
      />
      {error ? <p role="alert" className="text-sm text-seal">{error}</p> : null}
      {!slot && !startTime ? <p className="text-xs text-ink-body">该时段没有剩余的 30 分钟空档，可手动指定时间。</p> : null}
    </form>
  );
}
