'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import useForegroundSync from '@/hooks/useForegroundSync';
import { getInspirationFragments } from '@/services/inspirationService';

const filters = [
  { id: 'inbox', label: '待整理' },
  { id: 'organized', label: '已整理' },
  { id: 'all', label: '全部' },
];

export default function InspirationRecords({ captureVersion }) {
  const [status, setStatus] = useState('inbox');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState([]);
  const [nextOffset, setNextOffset] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const requestId = useRef(0);
  const lastCaptureVersion = useRef(captureVersion);
  const currentList = useRef({ status, query });
  currentList.current = { status, query };

  const load = useCallback(async (offset = 0, { quiet = false } = {}) => {
    const id = ++requestId.current;
    if (!quiet) setLoading(true);
    setLoadError('');
    const { data, error } = await getInspirationFragments({ ...currentList.current, offset });
    if (id !== requestId.current) return false;
    setLoading(false);
    if (error || !data) {
      setLoadError(typeof error === 'string' ? error : '加载失败，请重试。');
      return false;
    }
    setItems((previous) => {
      if (!offset) return data.items;
      const seen = new Set(previous.map((item) => item.id));
      return [...previous, ...data.items.filter((item) => !seen.has(item.id))];
    });
    setNextOffset(data.next_offset);
    return true;
  }, []);

  useEffect(() => {
    if (lastCaptureVersion.current !== captureVersion) {
      lastCaptureVersion.current = captureVersion;
      setSearch('');
      if (status !== 'inbox' || query) {
        setStatus('inbox');
        setQuery('');
        return;
      }
    }
    setItems([]);
    setNextOffset(null);
    void load();
    return () => { requestId.current += 1; };
  }, [captureVersion, load, query, status]);
  useForegroundSync(() => load(0, { quiet: true }), { pollIntervalMs: 8000 });

  function submitSearch(event) {
    event.preventDefault();
    setQuery(search.trim());
  }

  return (
    <section aria-labelledby="inspiration-records-heading" className="space-y-4 text-ink">
      <header className="border-b border-rule pb-4">
        <h2 id="inspiration-records-heading" className="font-display text-xl font-semibold tracking-tight">
          已记录的灵感
        </h2>
      </header>

      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-rule bg-paper-muted/50 p-1"
        role="group" aria-label="筛选灵感碎片">
        {filters.map((filter) => (
          <Button
            key={filter.id}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={status === filter.id}
            onClick={() => setStatus(filter.id)}
            className={`min-h-11 whitespace-nowrap px-1.5 text-sm ${status === filter.id ? 'border-rule bg-paper text-ink shadow-sm' : 'text-ink-muted'}`}
          >
            {filter.label}
          </Button>
        ))}
      </div>

      <form role="search" className="flex gap-2" onSubmit={submitSearch}>
        <Input
          type="search"
          variant="boxed"
          aria-label="搜索灵感碎片"
          maxLength={120}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索原文或摘要"
          className="h-11 min-w-0"
        />
        <Button type="submit" variant="secondary" size="sm" className="min-h-11 shrink-0">搜索</Button>
      </form>
      {loadError ? (
        <InlineNotice tone="error" action={<Button type="button" size="sm" variant="ghost" onClick={() => void load()}>重试</Button>}>
          {loadError}
        </InlineNotice>
      ) : null}
      {loading ? <p role="status" className="text-sm text-ink-muted">正在加载…</p> : null}
      {!loading && !loadError && !items.length ? (
        <p className="rounded-lg border border-dashed border-rule bg-paper-muted/30 p-4 text-sm text-ink-muted">
          {query ? '没有匹配的灵感碎片。' : '这里还没有灵感碎片。'}
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className="space-y-2 rounded-lg border border-rule bg-paper-muted/30 p-3.5">
              {item.summary ? <p className="break-words text-sm font-semibold text-ink">{item.summary}</p> : null}
              <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-body">{item.content}</p>
              {item.tags?.length ? (
                <ul aria-label="标签" className="flex flex-wrap gap-1.5">
                  {item.tags.map((tag) => (
                    <li key={tag} className="max-w-full break-words rounded-md bg-paper-muted px-2 py-1 text-xs">{tag}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {nextOffset !== null ? (
        <Button type="button" variant="secondary" disabled={loading} onClick={() => void load(nextOffset)}>加载更多</Button>
      ) : null}
    </section>
  );
}
