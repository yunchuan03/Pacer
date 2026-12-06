'use client';

import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  buildCustomEventInitialTimeRange,
  toTimeInputValue,
} from '../utils/scheduleEventUtils';

export default function TemporaryEventComposer({
  periodLabel,
  periodEvents,
  targetDate,
  onCancel,
  onCreate,
}) {
  const { start, end } = useMemo(
    () => buildCustomEventInitialTimeRange(periodEvents, periodLabel, targetDate),
    [periodEvents, periodLabel, targetDate]
  );

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startTime, setStartTime] = useState(toTimeInputValue(start));
  const [endTime, setEndTime] = useState(toTimeInputValue(end));

  useEffect(() => {
    setTitle('');
    setDescription('');
    setStartTime(toTimeInputValue(start));
    setEndTime(toTimeInputValue(end));
  }, [start, end, periodLabel]);

  const handleSubmit = async (submitEvent) => {
    submitEvent.preventDefault();
    const wasCreated = await onCreate({
      title,
      description,
      startTime,
      endTime,
      periodLabel,
    });

    if (wasCreated) {
      setTitle('');
      setDescription('');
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
          <Button type="submit" variant="primary" size="sm">
            保存
          </Button>
        </div>
      </div>
      <Input
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="备注（可选）"
        variant="underline"
      />
    </form>
  );
}
