'use client';

import { useRef, useState } from 'react';
import { addMinutes, format, isValid, startOfDay } from 'date-fns';
import { FiCalendar } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { createScheduleEvent } from '@/services/scheduleApi';
import { getCurrentUserId } from '@/services/userSession';
import { invalidateCachedView } from '@/utils/viewCache';
import { placementOptions, readCalendar, slotLabel } from '@/features/schedule-planning/utils/placementOptions';
import { formatScheduleTime } from '@/features/schedule-planning/utils/scheduleEventUtils';
import { findConflict } from '@/features/schedule-planning/utils/scheduleSlots';
import { inspirationTime } from './inspirationTime';

const localTime = (date) => format(date, "yyyy-MM-dd'T'HH:mm");

export default function InspirationSchedule({ item }) {
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);

  async function run(action) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err.message || '未能读取日程，请重试。');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function open() {
    const calendar = await readCalendar();
    const created = new Date(item.created_at || Date.now());
    const parsed = inspirationTime(item.content, isValid(created) ? created : new Date());
    const date = parsed.date < startOfDay(new Date()) ? new Date() : parsed.date;
    const start = parsed.start || placementOptions(calendar, { date, period: parsed.period, minutes: 30, split: false })[0]?.start;
    setDraft({ title: parsed.title, time: start ? localTime(start) : '', minutes: 30, calendar });
  }
  async function confirm() {
    const userId = getCurrentUserId();
    const { data, error: failure } = await createScheduleEvent({
      title: draft.title.trim(), user_id: userId, source_type: 'custom', source_id: null,
      start_time: formatScheduleTime(start), end_time: formatScheduleTime(end),
      description: '来自速记', is_flexible: true, status: 'pending',
    }, { idempotencyKey: 'inspiration:' + item.id });
    if (failure || !data) {
      const calendar = await readCalendar();
      setDraft({ ...draft, calendar });
      throw new Error(failure || '添加失败，请重试。');
    }
    const actual = new Date(data.start_time);
    invalidateCachedView('schedule:u' + userId + ':' + format(actual, 'yyyy-MM-dd'));
    setSaved(data.status === 'canceled' ? '这条速记的日程已取消' : '已安排在 ' + format(actual, 'M月d日 HH:mm'));
  }
  if (saved) return <p role="status" className="text-sm text-ink-muted">{saved}</p>;
  if (!draft) return (
    <>
      <Button type="button" size="sm" variant="ghost" className="min-h-11 px-2 text-ink-muted"
        disabled={busy} onClick={() => run(open)} aria-label={'加入日程「' + item.content.slice(0, 30) + '」'}>
        <FiCalendar aria-hidden />{busy ? '查找空档…' : '加入日程'}
      </Button>
      {error && <span role="alert" className="text-sm text-seal">{error}</span>}
    </>
  );
  const change = (patch) => { setDraft({ ...draft, ...patch }); setError(''); };
  const start = new Date(draft.time);
  const end = addMinutes(start, draft.minutes);
  const conflict = isValid(start) && findConflict(draft.calendar.events, start, end);
  const problem = !isValid(start) ? '请选择开始时间。' : start < new Date() ? '这个时间已经过去。'
    : conflict ? '这段时间已有安排。' : '';
  const option = problem && placementOptions(draft.calendar, {
    date: start > new Date() ? start : new Date(), after: +start || 0, minutes: draft.minutes, split: false,
  })[0];
  return (
    <fieldset disabled={busy} className="min-w-0 flex-1 space-y-2 border-t border-rule pt-3" aria-label="从速记安排日程">
      <Input variant="boxed" aria-label="日程标题" value={draft.title} maxLength={200} onChange={(e) => change({ title: e.target.value })} />
      <div className="flex flex-wrap gap-2">
        <Input type="datetime-local" variant="boxed" aria-label="日程开始时间" className="min-h-11 min-w-0 flex-1 basis-48"
          value={draft.time} onChange={(e) => change({ time: e.target.value })} />
        <Select aria-label="日程时长" className="min-h-11 w-auto" value={draft.minutes} onChange={(e) => change({ minutes: Number(e.target.value) })}>
          {[15, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n} 分钟</option>)}
        </Select>
      </div>
      {problem && <p className="text-sm text-ink-muted">{problem}
        {option && <Button type="button" variant="ghost" onClick={() => change({ time: localTime(option.start) })}>改到{slotLabel(option)}</Button>}
      </p>}
      {error && !problem && <p role="alert" className="text-sm text-seal">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => { setError(''); setDraft(null); }}>取消</Button>
        <Button type="button" disabled={!!problem || !draft.title.trim()} onClick={() => run(confirm)}>确认加入</Button>
      </div>
    </fieldset>
  );
}
