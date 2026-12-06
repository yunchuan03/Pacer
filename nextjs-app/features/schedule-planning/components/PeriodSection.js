'use client';

import { useState } from 'react';
import { FaChevronDown, FaChevronRight, FaPlus } from 'react-icons/fa';

import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';

import { TASK_DRAG_DATA_TYPE } from '../constants';
import ScheduleEventCard from './ScheduleEventCard';
import TemporaryEventComposer from './TemporaryEventComposer';

const parseDroppedTask = (dataTransfer) => {
  if (!dataTransfer) return null;
  const rawPayload =
    dataTransfer.getData(TASK_DRAG_DATA_TYPE) ||
    dataTransfer.getData('application/json') ||
    dataTransfer.getData('text/plain');

  if (!rawPayload) return null;

  try {
    const parsed = JSON.parse(rawPayload);
    return parsed && typeof parsed === 'object' && parsed.title ? parsed : null;
  } catch {
    return null;
  }
};

export default function PeriodSection({
  label,
  events,
  currentDate,
  expanded,
  composerOpen,
  onToggleExpand,
  onToggleComposer,
  onCreateCustomEvent,
  onDropTask,
  onStatusToggle,
  onPause,
  onFinishSegment,
  onContinue,
  onEdit,
  onDeleteEvent,
  onMoveStep,
  onTimeChange,
  isEventMutating,
}) {
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = (dragEvent) => {
    if (!onDropTask) return;
    dragEvent.preventDefault();
    if (dragEvent.dataTransfer) {
      dragEvent.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragOver) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = (dragEvent) => {
    if (!dragEvent.currentTarget.contains(dragEvent.relatedTarget)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (dropEvent) => {
    dropEvent.preventDefault();
    setIsDragOver(false);
    if (!onDropTask) return;

    const droppedTask = parseDroppedTask(dropEvent.dataTransfer);
    if (droppedTask) {
      void onDropTask(droppedTask, label);
    }
  };

  return (
    <section
      aria-label={`${label}时段`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'space-y-4 border-b border-rule py-5 transition-colors',
        isDragOver ? 'bg-paper-muted/70 outline outline-1 outline-ink/35' : ''
      )}
    >
      <div className="flex items-center justify-between border-b border-rule pb-2.5">
        <div className="flex items-center gap-3">
          <h2 className="font-display text-lg font-semibold tracking-tight text-ink">{label}</h2>
          <span className="font-mono text-xs tabular-nums text-ink-muted">{events.length}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onToggleComposer(label)}
            aria-label={`在${label}添加临时事项`}
            className="text-ink-muted hover:text-ink"
          >
            <FaPlus className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onToggleExpand(label)}
            aria-label={expanded ? `折叠${label}` : `展开${label}`}
            aria-expanded={expanded}
            className="text-ink-muted hover:text-ink"
          >
            {expanded ? <FaChevronDown className="h-3.5 w-3.5" /> : <FaChevronRight className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      {composerOpen ? (
        <TemporaryEventComposer
          periodLabel={label}
          periodEvents={events}
          targetDate={currentDate}
          onCancel={() => onToggleComposer(null)}
          onCreate={onCreateCustomEvent}
        />
      ) : null}

      {expanded ? (
        events.length === 0 ? (
          <div className="rounded-sm border border-dashed border-rule bg-paper-muted/50 px-4 py-6 text-center text-sm text-ink-muted">
            暂无事项，可拖拽任务至此或点击右上角添加临时事项
          </div>
        ) : (
          <ol className="list-none p-0">
            {events.map((event, index) => (
              <ScheduleEventCard
                key={event.id ?? `${event.title}-${index}`}
                event={event}
                currentDate={currentDate}
                canMoveUp={index > 0}
                canMoveDown={index < events.length - 1}
                disabled={isEventMutating(event.id)}
                onStatusToggle={onStatusToggle}
                onPause={onPause}
                onFinishSegment={onFinishSegment}
                onContinue={onContinue}
                onEdit={onEdit}
                onDelete={onDeleteEvent}
                onMoveStep={onMoveStep}
                onTimeChange={onTimeChange}
              />
            ))}
          </ol>
        )
      ) : null}
    </section>
  );
}
