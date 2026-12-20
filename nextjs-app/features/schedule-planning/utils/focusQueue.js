import { getValidDate } from './scheduleEventUtils';

// A confirmed appointment wins ties. Past timestamps never keep an old item in focus.
export function focusQueue(agenda, plan, now) {
  const entries = agenda.open.map((event) => ({
    event, title: event.title, start: +getValidDate(event.start_time), end: +getValidDate(event.end_time),
  }));
  for (const block of plan?.firstBlocks.values() || []) {
    entries.push({ block, title: block.task.title, start: block.start, end: block.end });
  }
  const current = entries.find(({ event, start, end }) => event && start <= +now && end > +now);
  const upcoming = entries.filter((item) => item.end > +now)
    .sort((left, right) => left.start - right.start);
  if (current) return current;
  const focus = upcoming[0];
  // A later appointment should not hide a real gap before it.
  const offer = plan?.offer?.one;
  if (focus?.event && offer && offer.from - now <= 60000 && offer.to <= focus.start
    && !agenda.open.some((event) => agenda.issues.get(event.id)?.overdue)) return null;
  return focus;
}
