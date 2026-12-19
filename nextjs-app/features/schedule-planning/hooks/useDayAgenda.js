'use client';

import { useEffect, useMemo, useState } from 'react';
import { buildDayAgenda, filterDayAgenda } from '../utils/dayAgenda';

export default function useDayAgenda(events, currentDate, preference) {
  const [now, setNow] = useState(() => new Date());
  const [filter, setFilter] = useState('all');
  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 30000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  useEffect(() => { setFilter('all'); }, [currentDate]);

  const agenda = useMemo(() => buildDayAgenda(events, currentDate, now, preference), [events, currentDate, now, preference]);
  const groups = useMemo(() => filterDayAgenda(agenda, filter), [agenda, filter]);
  return { agenda, filter, setFilter, groups, now };
}
