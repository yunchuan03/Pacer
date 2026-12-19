'use client';

import { FiArrowRight } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/cn';
import { duration } from '../utils/taskForecast';

function RouteResult({ option, selected }) {
  const { stops, impact, time, from, to } = option;
  const [first] = stops;
  const multiple = stops.length > 1;
  return (
    <span className="block min-w-0 flex-1 space-y-1">
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="break-words text-[15px] font-semibold leading-6 text-ink sm:text-base">{option.title}</span>
      </span>
      <span className="flex flex-wrap items-baseline gap-x-2 text-[13px] leading-5 tabular-nums text-ink-body">
        {option.active || option.recommended ? (
          <span className="text-xs font-medium text-moss">{option.active ? '当前路线' : '推荐'}</span>
        ) : null}
        <span>{selected || multiple ? from + '–' + to + ' · 共 ' + time : time + ' · ' + first.finish}</span>
      </span>
      {selected ? (
        <span className="block pt-1">
          {stops.slice(0, 3).map((stop, index) => (
            <span key={stop.project.id} className={cn('relative block break-words text-[13px] leading-5', multiple && 'pl-4',
              index !== stops.length - 1 && 'pb-2')}>
              {multiple ? <>
                {index !== stops.length - 1 ? <span aria-hidden="true" className="absolute bottom-[-10px] left-[3px] top-2.5 w-px bg-moss/40" /> : null}
                <span aria-hidden="true" className="absolute left-0 top-1.5 size-[7px] rounded-full bg-moss" />
                <span className="block font-medium text-ink">{stop.start}　{stop.name} · {duration(stop.minutes)}</span>
              </> : null}
              {stop.outcome ? <span className="block text-ink">今日成果 · {stop.outcome}</span> : null}
              <span className="text-moss">
                {stop.target !== stop.name || (!multiple && stop.milestone) ? stop.target + ' · ' : ''}{stop.finish}
              </span>
              {stop.project.hasOutline ? <span className="block text-xs text-ink-muted">仅估算已展开的阶段</span> : null}
            </span>
          ))}
          {stops.length > 3 ? <span className="block pl-4 text-xs text-ink-body">另有 {stops.length - 3} 个项目</span> : null}
        </span>
      ) : null}
      {impact && (selected || impact.warning) ? (
        <span className={cn('block break-words text-xs leading-5', impact.warning ? 'text-seal' : 'text-ink-body')}>{impact.text}</span>
      ) : null}
    </span>
  );
}

export default function RoutePicker({ options, selected, onPreview, disabled, onFollow }) {
  return (
    <div className="space-y-3 pb-2">
      <div role="radiogroup" aria-label="今日路线" className="space-y-1">
        {options.map((option) => {
          const checked = option === selected;
          return (
            <label key={option.key}
              className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-moss',
                checked ? 'border-moss/50 bg-moss/[0.05]' : 'border-transparent hover:bg-paper-muted')}>
              <input type="radio" name="today-route" aria-label={option.title + '，今天用 ' + option.time}
                checked={checked} disabled={disabled} onChange={() => onPreview(option.key)}
                className="mt-1 size-4 shrink-0 accent-moss" />
              <RouteResult option={option} selected={checked} />
            </label>
          );
        })}
      </div>
      <Button type="button" className="min-h-12 w-full gap-2" disabled={disabled} onClick={() => onFollow(selected.route)}>
        {selected.active ? '继续这条路线' : '按这条走'} <FiArrowRight aria-hidden="true" />
      </Button>
    </div>
  );
}
