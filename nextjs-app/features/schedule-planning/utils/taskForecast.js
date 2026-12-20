import { addDays, format, isSameDay } from 'date-fns';

export function duration(minutes) {
  if (minutes < 60) return minutes + ' 分钟';
  return Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分钟' : '');
}

export function finishTime(end, now) {
  if (!end) return '暂无法估算';
  const day = isSameDay(end, now) ? '今天' : isSameDay(end, addDays(now, 1)) ? '明天'
    : format(end, new Date(end).getFullYear() === now.getFullYear() ? 'M月d日' : 'yyyy年M月d日');
  return day + ' ' + format(end, 'HH:mm');
}

export function todayChoices(plan) {
  const day = plan.days[0];
  const requested = new Map(plan.todayTasks?.map(({ key, minutes }) => [key, minutes]));
  const order = new Map(plan.projects.map(({ id }, index) => [id, index]));
  const rows = [];
  for (const row of plan.forecasts.values()) {
    const { task, key, reservation } = row;
    const fixed = reservation && reservation.to > +plan.now && isSameDay(reservation.from, day.date);
    if (!fixed && (reservation || row.blocked || task.start_date > day.key)) continue;
    const earliest = task.defer_until ? +new Date(task.defer_until) : 0;
    const canStart = day.available >= 15 && day.openWindows.some(([from, to]) => to - Math.max(earliest, from) >= 15 * 60000);
    if (!fixed && !canStart && !requested.has(key)) continue;
    const assigned = row.today.reduce((sum, block) => sum + block.minutes, 0);
    const target = Math.min(row.remaining, requested.get(key) ?? assigned + row.booked);
    rows.push({ ...row, fixed, assigned, target, checked: fixed || target > 0 });
  }
  rows.sort((a, b) => Number(b.checked) - Number(a.checked)
    || (a.reservation?.from ?? a.today[0]?.start ?? Infinity) - (b.reservation?.from ?? b.today[0]?.start ?? Infinity)
    || order.get(a.task.project_id) - order.get(b.task.project_id)
    || (a.task.parent_order || 0) - (b.task.parent_order || 0) || (a.task.order || 0) - (b.task.order || 0));
  return rows;
}

export function changeTodayTasks(rows, key, minutes) {
  return rows.flatMap((row) => {
    const target = row.key === key ? minutes : row.target;
    return target > 0 ? [{ key: row.key, minutes: target }] : [];
  });
}

// Pick one continuous step. A partial step must leave a schedulable remainder.
export function pickSingleStep(rows, windows, capacity = 30, light = false) {
  for (const [from, to] of windows) {
    const options = rows.flatMap(({ task, key, remaining, limit = Infinity }) => {
      const start = Math.max(from, task.defer_until ? +new Date(task.defer_until) : 0);
      const at = Math.ceil(start / 60000) * 60000;
      const room = Math.min(30, capacity, limit, Math.floor((to - at) / 60000));
      const minutes = remaining <= room ? remaining : Math.min(room, remaining - 15);
      return minutes >= 15 ? [{ key, minutes, from: at, to: at + minutes * 60000, whole: minutes === remaining }] : [];
    });
    options.sort((a, b) => a.from - b.from || Number(b.whole) - Number(a.whole) || (light ? a.minutes - b.minutes : 0));
    if (options.length) return options[0];
  }
  return null;
}
