'use client';

import ScheduleEventCard from './ScheduleEventCard';

export default function PendingSection({
  events,
  currentDate,
  isEventMutating,
  onStatusToggle,
  onPause,
  onFinishSegment,
  onContinue,
  onEdit,
  onDeleteEvent,
  onTimeChange,
}) {
  if (events.length === 0) {
    return null;
  }

  return (
    <section className="space-y-3 border-b border-rule border-l-2 border-l-ochre py-5 pl-4">
      <div className="flex items-center justify-between border-b border-rule pb-2.5">
        <h2 className="font-display text-lg font-semibold tracking-tight text-ink">待安排</h2>
        <span className="font-mono text-xs tabular-nums text-ink-muted">{events.length}</span>
      </div>
      <ol className="list-none p-0">
        {events.map((event, index) => (
          <ScheduleEventCard
            key={event.id ?? `${event.title}-${index}`}
            event={event}
            currentDate={currentDate}
            canMoveUp={false}
            canMoveDown={false}
            disabled={isEventMutating(event.id)}
            allowTimeEditing={false}
            onStatusToggle={onStatusToggle}
            onPause={onPause}
            onFinishSegment={onFinishSegment}
            onContinue={onContinue}
            onEdit={onEdit}
            onDelete={onDeleteEvent}
            onMoveStep={() => {}}
            onTimeChange={onTimeChange}
          />
        ))}
      </ol>
    </section>
  );
}
