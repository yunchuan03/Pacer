'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { slotLabel } from '../utils/placementOptions';

function SlotDialog({ title, slots, close }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);
  return (
    <dialog ref={ref} aria-label="选择可用时间" onCancel={() => close(null)}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
      className="m-auto w-[min(90vw,24rem)] rounded-2xl bg-paper p-5 text-ink shadow-xl backdrop:bg-ink/40">
      <h2 className="break-words text-lg font-semibold">{title}</h2>
      <p className="mb-3 mt-1 text-sm text-ink-body">这个时段放不下整项任务，可以这样安排</p>
      {slots.map((slot, index) => <Button key={+slot.start} type="button" variant={index ? 'secondary' : 'primary'}
        className="mt-2 min-h-12 w-full flex-wrap" onClick={() => close(slot)}>
        {slotLabel(slot)} · {slot.shortMinutes ? '先做 ' + slot.shortMinutes + ' 分钟' : '完整安排'}
      </Button>)}
      <Button type="button" variant="ghost" className="mt-2 min-h-12 w-full" onClick={() => close(null)}>取消</Button>
    </dialog>
  );
}

export default function useSlotPicker() {
  const [request, setRequest] = useState(null);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.(null), []);
  const choose = useCallback((title, slots) => new Promise((resolve) => {
    pending.current?.(null);
    pending.current = resolve;
    setRequest({ title, slots });
  }), []);
  const close = (slot) => {
    pending.current?.(slot);
    pending.current = null;
    setRequest(null);
  };
  return { choose, dialog: request && <SlotDialog {...request} close={close} /> };
}
