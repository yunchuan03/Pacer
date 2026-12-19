'use client';

import React, { useState } from 'react';
import { addDays, differenceInCalendarDays, format } from 'date-fns';
import { TaskLaunchActions } from '@/components/tasks/TaskLaunchLink';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { getDailySchedule } from '@/services/scheduleApi';
import { findConflict, findOpenSlot } from '@/features/schedule-planning/utils/scheduleSlots';
import {
  buildDateWithTime,
  formatScheduleTime,
  getValidDate,
  normalizeEvents,
  parseScheduleDateParam,
  toTimeInputValue,
} from '@/features/schedule-planning/utils/scheduleEventUtils';
import MobileEditorSheet from './MobileEditorSheet';

export default function MobileEventEditorSheet({ event, events = [], currentDate, onClose, onSave }) {
  const originalStart = getValidDate(event.start_time);
  const originalEnd = getValidDate(event.end_time);
  const originalDate = format(originalStart || currentDate, 'yyyy-MM-dd');
  const startTime = toTimeInputValue(event.start_time);
  const endTime = toTimeInputValue(event.end_time);
  const endDayOffset = originalStart && originalEnd
    ? differenceInCalendarDays(originalEnd, originalStart)
    : 0;
  const [date, setDate] = useState(originalDate);
  const [startValue, setStartValue] = useState(startTime);
  const [endValue, setEndValue] = useState(endTime);
  const [suggestion, setSuggestion] = useState(null);

  const handleSave = async (fields) => {
    const title = fields.get('title').trim();
    if (!title) throw new Error('请输入日程标题。');
    const targetDate = parseScheduleDateParam(date);
    if (!targetDate) throw new Error('请选择有效的日程日期。');

    const start = date === originalDate && fields.get('start_time') === startTime
      ? originalStart
      : buildDateWithTime(targetDate, fields.get('start_time'));
    const end = date === originalDate && fields.get('end_time') === endTime
      ? originalEnd
      : buildDateWithTime(addDays(targetDate, endDayOffset), fields.get('end_time'));
    if (!start || !end || end <= start) throw new Error('结束时间须晚于开始时间。');

    if (start !== originalStart || end !== originalEnd) {
      let otherEvents = events;
      if (date !== format(currentDate, 'yyyy-MM-dd')) {
        const result = await getDailySchedule(date);
        if (result.error) throw new Error(result.error);
        otherEvents = normalizeEvents(result.data);
      }
      const conflict = findConflict(otherEvents, start, end, event.id);
      if (conflict) {
        if (!endDayOffset) {
          const slot = findOpenSlot({
            date: targetDate, events: otherEvents, minutes: (end - start) / 60000, after: start, exceptId: event.id,
          });
          if (slot && slot.end.getDate() === targetDate.getDate()) setSuggestion(slot);
        }
        throw new Error(`与「${conflict.title}」时间冲突，请调整时段。`);
      }
    }

    const updates = { title, description: fields.get('description').trim() };
    if (start !== originalStart) updates.start_time = formatScheduleTime(start);
    if (end !== originalEnd) updates.end_time = formatScheduleTime(end);
    await onSave(updates, date);
  };

  return (
    <MobileEditorSheet
      title="编辑日程"
      onClose={onClose}
      onSave={handleSave}
      extra={<TaskLaunchActions link={event.launch_link} />}
    >
      <label className="block space-y-1">
        <span>日程标题</span>
        <Input name="title" variant="boxed" defaultValue={event.title} required maxLength={255} className="min-h-11" />
      </label>
      <label className="block space-y-1">
        <span>备注</span>
        <Textarea name="description" defaultValue={event.description ?? ''} />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-0 flex-1 basis-40 space-y-1">
          <span>日期</span>
          <Input
            type="date"
            variant="boxed"
            value={date}
            onChange={(e) => { setDate(e.target.value); setSuggestion(null); }}
            required
            className="min-h-11"
          />
        </label>
        <Button
          type="button"
          variant="secondary"
          className="min-h-11"
          onClick={() => { setDate(format(addDays(new Date(), 1), 'yyyy-MM-dd')); setSuggestion(null); }}
        >
          改期到明天
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block min-w-0 space-y-1">
          <span>开始时间</span>
          <Input name="start_time" type="time" variant="boxed" value={startValue}
            onChange={(e) => { setStartValue(e.target.value); setSuggestion(null); }} required className="min-h-11" />
        </label>
        <label className="block min-w-0 space-y-1">
          <span>{endDayOffset > 0 ? '结束时间（跨日）' : '结束时间'}</span>
          <Input name="end_time" type="time" variant="boxed" value={endValue}
            onChange={(e) => { setEndValue(e.target.value); setSuggestion(null); }} required className="min-h-11" />
        </label>
      </div>
      {suggestion ? (
        <Button type="button" variant="secondary" className="min-h-12" onClick={() => {
          setStartValue(toTimeInputValue(suggestion.start));
          setEndValue(toTimeInputValue(suggestion.end));
          setSuggestion(null);
        }}>
          改到 {toTimeInputValue(suggestion.start)}–{toTimeInputValue(suggestion.end)}
        </Button>
      ) : null}
    </MobileEditorSheet>
  );
}
