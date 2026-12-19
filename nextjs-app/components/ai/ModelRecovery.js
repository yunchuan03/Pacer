'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { ModalProvider, useModal } from '@/context/ModalContext';

const AIConfigSettings = lazy(() => import('@/features/settings/components/AIConfigSettings'));

function Editor({ children, close }) {
  const ref = useRef(null);
  const { isOpen, modalContent, closeModal } = useModal();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);
  return (
    <dialog ref={ref} aria-label="模型配置" className="m-auto max-h-[88dvh] w-[min(94vw,42rem)] rounded-xl bg-paper p-4 text-ink backdrop:bg-ink/40"
      onSubmit={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={(event) => { event.preventDefault(); if (isOpen) closeModal(); else close(); }}>
      <div hidden={isOpen}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">模型配置</h2>
          <Button type="button" variant="secondary" className="min-h-11" onClick={close}>返回原处</Button>
        </div>
        <Suspense fallback={<p role="status">读取配置中…</p>}>{children || <AIConfigSettings />}</Suspense>
      </div>
      {isOpen && modalContent}
    </dialog>
  );
}

export function ModelSetup({ settings, onReturn, label = '去配置' }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="secondary" className="min-h-11" onClick={() => setOpen(true)}>{label}</Button>
    {open && createPortal(
      <ModalProvider>
        <Editor close={() => { setOpen(false); onReturn?.(); }}>{settings}</Editor>
      </ModalProvider>, document.body
    )}
  </>;
}

export default function ModelRecovery({ error, retry, prompt, settings, className }) {
  if (!error) return null;
  const config = /模型配置|配置.{0,8}模型|AI\s*配置|api[ _-]?(key|密钥)|模型.{0,15}(401|403|鉴权|认证)|invalid_api_key/i.test(error);
  return (
    <InlineNotice tone="error" className={className}>
      {error}
      {config && <>
        {prompt && <p className="mt-1 line-clamp-2 break-words text-ink-body">{prompt}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <ModelSetup settings={settings} />
          {retry && <Button type="button" className="min-h-11" onClick={retry}>重试</Button>}
        </div>
      </>}
    </InlineNotice>
  );
}
