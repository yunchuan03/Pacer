'use client';

import { useEffect, useRef, useState } from 'react';
import { FiArrowLeft, FiArrowRight, FiX } from 'react-icons/fi';
import { HiOutlineSparkles } from 'react-icons/hi2';
import { requestTaskSteps } from '@/services/aiAssistService';

function Description({ text }) {
  const [expanded, setExpanded] = useState(false);
  const preview = [...text.split('\n', 4).join('\n')].slice(0, 110).join('');
  const long = preview.length < text.length;
  return (
    <div className="w-full max-w-[21em]">
      <p aria-label="任务描述" className={text
        ? 'whitespace-pre-wrap break-words text-left text-base leading-7 text-ink-body'
        : 'text-sm text-ink-body'}>
        {long && !expanded ? preview + '…' : text || '还没有任务描述'}
      </p>
      {long ? <button type="button" className="min-h-11 px-3 text-sm text-moss"
        onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        {expanded ? '收起描述' : '展开描述'}
      </button> : null}
    </div>
  );
}

export default function TaskStepGuide({ task, day, cache }) {
  const { kind, id, title, description, project_name } = task;
  const key = JSON.stringify([day, kind, id, title, description?.trim() || '', project_name || '']);
  return <Guide key={key} task={task} cache={cache} cacheKey={key} />;
}

function Guide({ task, cache, cacheKey }) {
  const [guide, setGuide] = useState(() => cache?.current.get(cacheKey) || null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  const index = guide?.index ?? 0;
  const step = guide?.steps[index];
  const details = guide?.details[index];
  const description = task.description?.trim() || '';

  // Keep successful suggestions only for this visit to the schedule, across view changes.
  useEffect(() => {
    if (!guide || !cache) return;
    const entries = cache.current;
    entries.delete(cacheKey);
    entries.set(cacheKey, guide);
    if (entries.size > 12) entries.delete(entries.keys().next().value);
  }, [guide, cache, cacheKey]);
  useEffect(() => () => request.current?.abort(), []);

  async function refine() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    try {
      const steps = await requestTaskSteps(task, step, controller.signal);
      if (controller.signal.aborted) return;
      setGuide(guide
        ? { ...guide, details: { ...guide.details, [index]: steps }, expanded: true }
        : { steps, index: 0, details: {}, open: true });
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason.message === 'Network error. Please check your connection.'
          ? '连接失败，请检查网络。' : reason.message || '暂时没拿到可用的步骤。');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  function move(to) {
    request.current?.abort();
    request.current = null;
    setPending(false);
    setError('');
    if (guide) setGuide({ ...guide, open: to != null, index: to ?? index, expanded: to == null || to === index ? guide.expanded : false });
  }

  const last = step && index === guide.steps.length - 1;
  const sparkles = <HiOutlineSparkles className="size-4 shrink-0" aria-hidden="true" />;
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-3">
      <Description text={description} />
      {!guide?.open && !pending && !error ? (
        <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-moss-soft px-4 text-sm font-medium text-moss hover:bg-moss/10"
          onClick={() => guide ? move(index) : refine()}>
          {sparkles}{guide ? '查看上次细化' : description ? 'AI 细化这一步' : 'AI 帮我想第一步'}
        </button>
      ) : (
        <section aria-label="AI 建议" className="w-full rounded-2xl bg-moss-soft px-4 pb-1 pt-1.5 text-left text-ink">
          <div className="flex items-center gap-3 text-sm">
            <span className="inline-flex items-center gap-1.5 font-medium text-moss">{sparkles}AI 建议</span>
            {guide ? <span className="text-xs tabular-nums text-ink-body">第 {index + 1} / {guide.steps.length} 步</span> : null}
            <button type="button" aria-label="收起 AI 建议" className="-mr-3 ml-auto grid size-11 place-items-center text-ink-body"
              onClick={() => move(null)}><FiX aria-hidden="true" /></button>
          </div>
          {guide ? <p aria-live="polite" className="break-words text-[1.0625rem] font-medium leading-7">{step}</p> : null}
          {details && guide.expanded ? (
            <ol aria-label="具体做法" className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-ink-body marker:text-moss">
              {details.map((item) => <li key={item} className="break-words pl-1">{item}</li>)}
            </ol>
          ) : null}
          {pending ? <p role="status" className="py-3 text-sm text-moss">{step ? '正在细化这一步…' : '正在整理步骤…'}</p> : null}
          {error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-x-2 text-sm text-ink-body">
            <span className="min-w-0 flex-1 break-words">{error}</span>
            <button type="button" className="min-h-11 px-2 font-medium text-moss" onClick={refine}>重试</button>
          </div> : null}
          {guide ? <div className="-mx-1 mt-2 flex flex-wrap items-center gap-x-2 text-sm text-moss">
            {index > 0 ? <button type="button" className="inline-flex min-h-11 items-center gap-1 px-1" onClick={() => move(index - 1)}>
              <FiArrowLeft aria-hidden="true" />上一步
            </button> : null}
            {!pending && !error ? <button type="button" className="min-h-11 px-1" aria-expanded={!!guide.expanded}
              onClick={() => details ? setGuide({ ...guide, expanded: !guide.expanded }) : refine()}>
              {details ? guide.expanded ? '收起' : '展开' : '再细一点'}
            </button> : null}
            <button type="button" className="ml-auto inline-flex min-h-11 items-center gap-1 px-1 font-medium"
              onClick={() => move(last ? null : index + 1)}>
              {last ? '收起建议' : <>下一步<FiArrowRight aria-hidden="true" /></>}
            </button>
          </div> : null}
        </section>
      )}
    </div>
  );
}
