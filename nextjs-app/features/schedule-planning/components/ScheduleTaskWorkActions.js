'use client';

import { useMemo, useState } from 'react';
import { deferProposal } from '../utils/placementOptions';
import { finishTime } from '../utils/taskForecast';
import { FiCheck } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { triggerHaptic } from '@/services/nativeBridge';
import { isTaskEvent, isSubtaskEvent } from '../utils/scheduleEventUtils';

export default function ScheduleTaskWorkActions({ event, block, plan, disabled, focus = false, onStatusToggle }) {
  const [editing, setEditing] = useState(false);
  const deferSlot = useMemo(() => plan?.inputs && (event || block)
    ? deferProposal(plan.inputs, plan, event, block, plan.now) : null, [plan, event, block]);
  const [minutes, setMinutes] = useState('');
  const linked = block || (event?.source_id && (isTaskEvent(event) || isSubtaskEvent(event)));
  const partial = block && plan?.forecasts?.get(block.key)?.remaining > block.minutes;
  const act = async (action, remaining) => {
    const saved = await onStatusToggle(event, { block, action, minutes: remaining, ...(action === 'defer' && deferSlot ? { deferSlot } : {}) });
    if (saved !== false) {
      setEditing(false);
      if (focus && action === 'complete') void triggerHaptic('success');
    }
  };
  if (editing) return (
    <form className="max-w-full space-y-2 text-center" onSubmit={(e) => {
      e.preventDefault();
      void act('remaining', Number(minutes));
    }}>
      <p className="text-sm font-medium text-ink">这项任务还需要多久？</p>
      <div className="flex flex-wrap justify-center gap-2">
        {[15, 30, 60].map((value) => (
          <Button type="button" key={value} variant="secondary" className="min-h-11 px-3" disabled={disabled}
            onClick={() => act('remaining', value)}>{value} 分钟</Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1">
        <input aria-label="剩余分钟数" className="min-h-11 w-24 rounded-md border border-rule bg-paper px-2 text-base"
          type="number" required inputMode="numeric" min="1" max="600000" step="1" placeholder="分钟数"
          value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        <Button type="submit" className="min-h-11 px-3" disabled={disabled || !minutes}>确定</Button>
        <Button type="button" variant="ghost" className="min-h-11 px-2" disabled={disabled} onClick={() => setEditing(false)}>取消</Button>
      </div>
    </form>
  );
  return (
    <div className={focus ? 'flex flex-col items-center gap-1' : 'flex flex-wrap items-center gap-1'}>
      <Button type="button" disabled={disabled} className={focus ? 'min-h-12 min-w-40 rounded-full px-8 text-base' : 'min-h-11 px-3'}
        onClick={() => act('complete')}><FiCheck aria-hidden="true" />{partial ? '整项完成' : '完成'}</Button>
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" className="min-h-11 px-2.5 text-sm text-ink-body" disabled={disabled}
          onClick={() => act('defer')}>{deferSlot ? '推至' + finishTime(deferSlot.start, plan.now) : '稍后处理'}</Button>
        {linked ? <Button type="button" variant="ghost" className="min-h-11 px-2.5 text-sm text-ink-body"
          disabled={disabled} onClick={() => setEditing(true)}>没做完</Button> : null}
      </div>
    </div>
  );
}
