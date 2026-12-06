'use client';

import { useEffect, useState } from 'react';
import { getValidDate } from '../utils/scheduleEventUtils';

const pad = (value) => String(value).padStart(2, '0');

export default function LiveStopwatch({ startTime, workLog, className }) {
  const [now, setNow] = useState(Date.now);
  const started = getValidDate(workLog?.resumed_at || startTime)?.getTime();

  useEffect(() => {
    if (started === undefined) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [started]);

  if (started === undefined) return <span className={className}>计时中</span>;

  const seconds = (workLog?.elapsed_seconds ?? 0) + Math.max(0, Math.floor((now - started) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutesAndSeconds = `${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return <span className={className}>{hours > 0 ? `${pad(hours)}:${minutesAndSeconds}` : minutesAndSeconds}</span>;
}
