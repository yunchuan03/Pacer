'use client';

import { addDays, format, isToday } from 'date-fns';
import { FiCalendar, FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { parseScheduleDateParam } from '../utils/scheduleEventUtils';

export default function DateNavigator({ currentDate, onDateChange, disabled }) {
  return (
    <div className="flex shrink-0 items-center">
      <Button type="button" variant="ghost" size="icon" disabled={disabled}
        aria-label="上一天" onClick={() => onDateChange(addDays(currentDate, -1))} className="h-11 w-11">
        <FiChevronLeft aria-hidden="true" />
      </Button>
      <label className="relative grid h-11 w-11 cursor-pointer place-items-center rounded-lg hover:bg-paper-muted focus-within:ring-1 focus-within:ring-ink">
        <FiCalendar aria-hidden="true" />
        <input type="date" aria-label="跳转到日期" disabled={disabled}
          value={format(currentDate, 'yyyy-MM-dd')}
          onChange={(event) => {
            const next = parseScheduleDateParam(event.target.value);
            if (next) onDateChange(next);
          }}
          onClick={(event) => event.currentTarget.showPicker?.()}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </label>
      <Button type="button" variant="ghost" size="icon" disabled={disabled}
        aria-label="下一天" onClick={() => onDateChange(addDays(currentDate, 1))} className="h-11 w-11">
        <FiChevronRight aria-hidden="true" />
      </Button>
      {!isToday(currentDate) ? (
        <Button type="button" size="sm" variant="ghost" disabled={disabled}
          onClick={() => onDateChange(new Date())} className="min-h-11 px-2 text-slate-ink">今天</Button>
      ) : null}
    </div>
  );
}
