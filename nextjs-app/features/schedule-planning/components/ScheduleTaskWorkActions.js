'use client';

import { Button } from '@/components/ui/button';
import { getResolvedSourceType, isInProgressEvent } from '../utils/scheduleEventUtils';

export const canFinishTaskWork = (event) =>
  ['task', 'subtask'].includes(getResolvedSourceType(event)) &&
  (isInProgressEvent(event) || (event.status === 'pending' && Boolean(event.actual_start_time)));

export default function ScheduleTaskWorkActions({ event, disabled, mobile, onPause, onFinishSegment, onStatusToggle, onContinue }) {
  const className = mobile ? 'min-h-12' : undefined;
  const complete = () => onStatusToggle(event, { complete: true });
  if (event.work_log?.completion === 'segment') {
    return onContinue ? (
      <Button type="button" variant="secondary" size="sm" className={className} disabled={disabled} onClick={() => onContinue(event)}>续排下一段</Button>
    ) : null;
  }
  if (!canFinishTaskWork(event) || !onFinishSegment) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {isInProgressEvent(event) ? (
        onPause ? <Button type="button" variant="secondary" size="sm" className={className} disabled={disabled} onClick={() => onPause(event)}>暂停</Button> : null
      ) : <Button type="button" variant="secondary" size="sm" className={className} disabled={disabled} onClick={() => onStatusToggle(event)}>恢复计时</Button>}
      <Button type="button" variant="primary" size="sm" className={className} disabled={disabled} onClick={() => onFinishSegment(event)}>结束本段</Button>
      <Button type="button" variant="secondary" size="sm" className={className} disabled={disabled} onClick={complete}>完成任务</Button>
    </div>
  );
}
