'use client';

import { useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { FiCalendar } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { getScheduleEventPath, getValidDate, toTimeInputValue } from '../utils/scheduleEventUtils';
import { quickScheduleTaskForToday } from '../utils/scheduleTaskQuickAdd';
import useSlotPicker from '../hooks/useSlotPicker';

export default function TaskScheduleControl({ task, mobile = false, canSchedule = true, onRefresh }) {
  const [saving, setSaving] = useState(false);
  const picker = useSlotPicker();
  const [error, setError] = useState('');
  const placement = task.next_schedule;
  const start = getValidDate(placement?.start_time);

  const handleSchedule = async () => {
    setSaving(true);
    setError('');
    try {
      const { error: requestError, canceled } = await quickScheduleTaskForToday(task, { choose: picker.choose });
      if (canceled) return;
      await onRefresh?.();
      if (requestError) setError(requestError);
    } finally {
      setSaving(false);
    }
  };

  if (start) {
    const time = `${format(start, 'M月d日 HH:mm')} – ${toTimeInputValue(placement.end_time)}`;
    return (
      <Link
        href={getScheduleEventPath(mobile ? '/m' : '/schedule', placement)}
        aria-label={`查看「${task.title}」的日程，${time}`}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-xs font-medium text-slate-ink underline-offset-2 hover:underline"
      >
        <FiCalendar className="shrink-0" aria-hidden="true" />
        <span>{time}</span>
      </Link>
    );
  }
  if (!canSchedule || task.status === 'completed' || task.subtasks?.length > 0) return null;
  if (task.blocking_tasks?.length) {
    return <span className="text-xs text-ink-body">等待 {task.blocking_tasks.join('、')}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {picker.dialog}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className={mobile ? 'min-h-11' : ''}
        onClick={handleSchedule}
        disabled={saving}
      >
        <FiCalendar aria-hidden="true" />
        {saving ? '安排中…' : '加入今天'}
      </Button>
      {error ? <span role="alert" className="text-xs text-seal">{error}</span> : null}
    </span>
  );
}
