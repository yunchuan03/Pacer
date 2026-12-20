'use client';

import { useEffect, useRef, useState } from 'react';
import { endOfDay, format } from 'date-fns';
import { FiX } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import ScheduleAgentSettings from './ScheduleAgentSettings';
import { readIntention } from '../utils/dayChange';
import { roundUpToFiveMinutes } from '../utils/scheduleSlots';

export default function DayChangeDialog({ planning, close, onApply, onPlanned }) {
  const { plan, refreshing, agent } = planning;
  const ref = useRef(null);
  const [sentence, setSentence] = useState('');
  const [error, setError] = useState('');
  const [fallback, setFallback] = useState(null);
  const [choosingTime, setChoosingTime] = useState(false);
  const thinking = agent.thinking;
  const enabled = agent.settings.enabled;
  const [start, setStart] = useState(() => {
    const gap = !plan.day.rest && plan.day.openWindows[0];
    return format(gap ? gap[0] : roundUpToFiveMinutes(plan.now), 'HH:mm');
  });
  const [end, setEnd] = useState(() => {
    const gap = !plan.day.rest && plan.day.openWindows[0];
    const from = gap ? gap[0] : +roundUpToFiveMinutes(plan.now);
    return format(Math.min(gap ? gap[1] : +endOfDay(plan.now), from + 60 * 60000), 'HH:mm');
  });
  useEffect(() => {
    const dialog = ref.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);

  const intention = readIntention(sentence, plan.projects);
  const busy = refreshing || thinking;
  const apply = (request) => {
    setError('');
    try {
      if (!request) throw new Error('没听懂这次变化。可以说「下午有事」，或直接选下面的操作。');
      onApply(request);
    } catch (problem) {
      setError(problem.message);
    }
  };
  const ask = async (request, text = sentence.trim()) => {
    setFallback(null);
    // Pause and stop take effect immediately, even without connectivity.
    if (!enabled || navigator.onLine === false || ['pause', 'stop', 'resume'].includes(request?.type)
      || plan.conflict || plan.route || plan.change?.one || plan.change?.priority
      || (plan.todayTasks && !plan.change?.agent)) {
      if (!request && enabled) {
        setError(navigator.onLine === false ? '当前离线，可以直接选择时段或稍后再试。' : '已保留你指定的安排，请先处理当前路线。');
        return;
      }
      apply(request);
      return;
    }
    setError('');
    try {
      const applied = await agent.run(text, request);
      if (applied && ref.current) onPlanned();
    } catch (problem) {
      if (ref.current) {
        setError(problem.message);
        setFallback(request);
      }
    }
  };
  const resting = plan.day.rest && !plan.change?.pause;
  return (
    <dialog ref={ref} aria-label="计划有变" onCancel={close}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
      className="m-auto max-h-[85dvh] w-[min(92vw,26rem)] overflow-y-auto rounded-2xl bg-paper p-5 text-ink shadow-xl backdrop:bg-ink/40">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{choosingTime ? '今天什么时候有空？' : '计划有变'}</h2>
        <Button variant="ghost" aria-label="关闭调整" className="size-11 p-0" onClick={close}><FiX aria-hidden /></Button>
      </div>
      <p className="mb-4 text-sm text-ink-body">只调整今天的建议，固定安排不动。</p>
      {choosingTime ? (
        <form onSubmit={(event) => { event.preventDefault(); void ask({ type: 'window', start, end }, '今天只有 ' + start + ' 到 ' + end + ' 有空'); }}>
          <div className="flex items-center gap-2">
            <input type="time" required disabled={busy} aria-label="有空开始时间" className="min-h-12 min-w-0 flex-1 rounded-lg border border-rule bg-paper px-2"
              value={start} onChange={(event) => setStart(event.target.value)} />
            <span>至</span>
            <input type="time" required disabled={busy} aria-label="有空结束时间" className="min-h-12 min-w-0 flex-1 rounded-lg border border-rule bg-paper px-2"
              value={end} onChange={(event) => setEnd(event.target.value)} />
          </div>
          <Button type="submit" disabled={busy} className="mt-4 min-h-12 w-full">{resting ? '这段时间只做一件' : '只排这段时间'}</Button>
          <Button type="button" variant="ghost" className="min-h-12 w-full" onClick={() => { agent.cancel(); setChoosingTime(false); setError(''); }}>返回</Button>
        </form>
      ) : (
        <>
          <div className="mb-3 divide-y divide-rule">
            {resting || plan.offer ? <Button className="min-h-12 w-full" disabled={busy}
              onClick={() => void ask({ type: 'single' }, '现在有空，想做一件事，做完就停')}>有空，想做一件事</Button> : null}
            {!resting ? <Button className="min-h-12 w-full" disabled={busy} onClick={() => apply({ type: plan.change?.pause ? 'resume' : 'pause' })}>
                {plan.change?.pause ? '从现在继续' : '先停一下，回来再排'}
              </Button> : null}
            <Button variant="ghost" className="min-h-12 w-full" disabled={busy} onClick={() => {
              setError('');
              setChoosingTime(true);
            }}>我知道什么时候有空</Button>
            {!resting && plan.change?.pause !== 'stop' ? <Button variant="ghost" className="min-h-12 w-full"
              disabled={busy} onClick={() => apply({ type: 'stop' })}>今天就到这儿</Button> : null}
          </div>
          <form className="flex gap-2" onSubmit={(event) => {
            event.preventDefault();
            void ask(intention);
          }}>
            <input aria-label="说说今天的变化" className="min-h-12 min-w-0 flex-1 rounded-lg border border-rule bg-paper px-3 text-base"
              placeholder={enabled ? "说说今天的状态和打算" : "例如，只有半小时"} value={sentence} disabled={thinking} maxLength={180}
              onChange={(event) => { setError(''); setSentence(event.target.value); }} />
            <Button type="submit" disabled={busy || (!enabled && !sentence.trim())} className="min-h-12 px-3">
              {thinking ? '试排中…' : enabled ? '帮我排' : '调整'}
            </Button>
          </form>
          {error && enabled && fallback ? <Button className="min-h-11 w-full" variant="ghost"
            onClick={() => apply(fallback)}>用本地排程调整</Button> : null}
          {thinking ? <Button type="button" className="min-h-11 w-full" variant="ghost" onClick={agent.cancel}>
            停止试排
          </Button> : null}
          {agent.message && !error && !thinking ? <p role="status" className="py-2 text-sm">{agent.message}</p> : null}
          <div className="mt-3"><ScheduleAgentSettings /></div>
        </>
      )}
      {choosingTime && error && enabled ? <Button variant="ghost" className="min-h-11 w-full"
        onClick={() => apply({ type: 'window', start, end })}>直接按这个时段调整</Button> : null}
      {error ? <p role="alert" className="mt-2 break-words text-sm leading-6 text-seal">{error}</p> : null}
    </dialog>
  );
}
