'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiEdit2, FiTrash2 } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InlineNotice } from '@/components/ui/InlineNotice';
import SwipeActionRow from '@/features/mobile/components/SwipeActionRow';
import useForegroundSync from '@/hooks/useForegroundSync';
import { getInspirationFragments } from '@/services/inspirationService';
import InspirationRecordDialog from './InspirationRecordDialog';
import InspirationSchedule from './InspirationSchedule';

const pageSize = 10;
const filters = [
  { id: 'inbox', label: '待整理' },
  { id: 'organized', label: '已整理' },
  { id: 'all', label: '全部' },
];

function InspirationCard({ item, swipeActions, isOpen, onOpenChange, onAction }) {
  const content = (
    <>
      {item.summary ? <p className="break-words text-sm font-semibold text-ink">{item.summary}</p> : null}
      <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-body">{item.content}</p>
      {item.tags?.length ? (
        <ul aria-label="标签" className="flex flex-wrap gap-1.5">
          {item.tags.map((tag) => (
            <li key={tag} className="max-w-full break-words rounded-md bg-paper-muted px-2 py-1 text-xs">{tag}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
  const edit = () => onAction({ item, deleting: false });
  const remove = () => onAction({ item, deleting: true });

  if (swipeActions) {
    const title = (item.summary || item.content).slice(0, 30);
    return (
      <li>
        <button type="button" className="sr-only focus:not-sr-only focus:p-2" aria-expanded={isOpen}
          onClick={() => onOpenChange(!isOpen)}>
          灵感「{title}」的操作
        </button>
        <SwipeActionRow
          className="rounded-xl"
          isOpen={isOpen}
          onOpenChange={onOpenChange}
          actions={[
            {
              key: 'edit',
              label: '编辑',
              ariaLabel: `编辑灵感「${title}」`,
              icon: <FiEdit2 className="h-4 w-4" />,
              onClick: edit,
            },
            {
              key: 'delete',
              label: '删除',
              ariaLabel: `删除灵感「${title}」`,
              tone: 'danger',
              icon: <FiTrash2 className="h-4 w-4" />,
              onClick: remove,
            },
          ]}
        >
          <div className="min-h-[60px] space-y-2 rounded-xl border border-rule bg-paper-muted/30 px-3.5 py-4">
            {content}
            <InspirationSchedule item={item} />
          </div>
        </SwipeActionRow>
      </li>
    );
  }

  return (
    <li className="space-y-2 rounded-lg border border-rule bg-paper-muted/30 p-3.5">
      {content}
      <div className="-mb-1.5 flex flex-wrap justify-end gap-1">
        <InspirationSchedule item={item} />
        <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2 text-ink-muted" onClick={edit}>
          <FiEdit2 aria-hidden="true" />编辑
        </Button>
        <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2 text-seal hover:bg-seal-soft hover:text-seal" onClick={remove}>
          <FiTrash2 aria-hidden="true" />删除
        </Button>
      </div>
    </li>
  );
}

export default function InspirationRecords({ captureVersion, swipeActions = false }) {
  const [status, setStatus] = useState('inbox');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState([]);
  const [nextOffset, setNextOffset] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [dialog, setDialog] = useState(null);
  const [openSwipeId, setOpenSwipeId] = useState(null);
  const visibleCount = useRef(pageSize);
  const requestId = useRef(0);
  const lastCaptureVersion = useRef(captureVersion);
  const currentList = useRef({ status, query });
  currentList.current = { status, query };

  const load = useCallback(async (offset = 0, { quiet = false } = {}) => {
    const id = ++requestId.current;
    if (!quiet) setLoading(true);
    setLoadError('');
    // Refresh the loaded pages together so a deletion cannot skip a row at a page boundary.
    const target = offset ? pageSize : visibleCount.current;
    const rows = [];
    let cursor = offset;
    do {
      const { data, error } = await getInspirationFragments({
        ...currentList.current, offset: cursor, limit: Math.min(20, target - rows.length),
      });
      if (id !== requestId.current) return false;
      if (error || !data) {
        setLoading(false);
        setLoadError(typeof error === 'string' ? error : '加载失败，请重试。');
        return false;
      }
      rows.push(...data.items);
      cursor = data.items.length && data.next_offset > cursor ? data.next_offset : null;
    } while (cursor != null && rows.length < target);
    visibleCount.current = Math.max(pageSize, offset + rows.length);
    setLoading(false);
    if (!offset && swipeActions) {
      setOpenSwipeId((openId) => rows.some((row) => row.id === openId) ? openId : null);
    }
    setItems((previous) => {
      const merged = offset ? [...previous, ...rows] : rows;
      return [...new Map(merged.map((item) => [item.id, item])).values()];
    });
    setNextOffset(cursor);
    return true;
  }, [swipeActions]);

  useEffect(() => {
    setOpenSwipeId(null);
    if (lastCaptureVersion.current !== captureVersion) {
      lastCaptureVersion.current = captureVersion;
      setSearch('');
      if (status !== 'inbox' || query) {
        setStatus('inbox');
        setQuery('');
        return;
      }
    }
    visibleCount.current = pageSize;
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

  function finishChange(updated) {
    const id = dialog.item.id;
    setDialog(null);
    setItems((previous) => previous.flatMap((row) => {
      if (row.id !== id) return [row];
      return updated ? [updated] : [];
    }));
    if (!updated) setNextOffset((offset) => offset == null ? null : offset - 1);
    void load(0, { quiet: true });
  }

  return (
    <section aria-labelledby="inspiration-records-heading" className="space-y-4 text-ink">
      <header className="flex flex-wrap items-center justify-between gap-1 border-b border-rule pb-4">
        <h2 id="inspiration-records-heading" className="font-display text-xl font-semibold tracking-tight">
          已记录的灵感
        </h2>
        {swipeActions && items.length > 0 ? (
          <span className="text-xs text-ink-muted">左滑可编辑或删除</span>
        ) : null}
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
            <InspirationCard
              key={item.id}
              item={item}
              swipeActions={swipeActions}
              isOpen={openSwipeId === item.id}
              onOpenChange={(open) => setOpenSwipeId(open ? item.id : null)}
              onAction={setDialog}
            />
          ))}
        </ul>
      ) : null}
      {nextOffset !== null ? (
        <Button type="button" variant="secondary" disabled={loading} onClick={() => void load(nextOffset)}>加载更多</Button>
      ) : null}
      {dialog ? (
        <InspirationRecordDialog
          {...dialog}
          onCancel={() => { setDialog(null); void load(0, { quiet: true }); }}
          onSaved={finishChange}
        />
      ) : null}
    </section>
  );
}
