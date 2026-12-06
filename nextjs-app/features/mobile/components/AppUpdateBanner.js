'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useModal } from '@/context/ModalContext';
import { checkForAppUpdate, dismissUpdateVersion } from '@/services/appUpdateService';
import AppUpdateDetails from './AppUpdateDetails';

function AppUpdateDialog({ update, onDismiss, onClose }) {
  const titleId = useId();
  const title = useRef(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    title.current?.focus({ preventScroll: true });
    return () => previousFocus?.focus({ preventScroll: true });
  }, []);

  const keepFocusInDialog = (event) => {
    if (event.key !== 'Tab') return;
    const buttons = event.currentTarget.querySelectorAll('button:not(:disabled)');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    const boundary = event.shiftKey ? first : last;
    if (event.target === boundary || event.target === title.current) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={keepFocusInDialog}
      className="space-y-3 rounded-xl border border-rule bg-paper p-4 shadow-lg"
    >
      <h2 id={titleId} ref={title} tabIndex={-1} className="break-words font-display text-lg font-semibold text-ink">
        {update.forceUpdate ? '需要更新至' : '发现新版本'} {update.version}
      </h2>
      <AppUpdateDetails remote={update.remote} onDownloaded={onClose}>
        {!update.forceUpdate ? (
          <Button type="button" variant="ghost" className="min-h-12" onClick={onDismiss}>
            暂不提示
          </Button>
        ) : null}
      </AppUpdateDetails>
    </section>
  );
}

export default function AppUpdateBanner() {
  const [update, setUpdate] = useState(null);
  const { openModal, closeModal } = useModal();

  useEffect(() => {
    let active = true;
    void checkForAppUpdate().then((result) => {
      if (active && result.status === 'available') setUpdate(result);
    });
    return () => { active = false; };
  }, []);

  if (!update) return null;

  const viewUpdate = () => {
    openModal(
      <AppUpdateDialog
        update={update}
        onClose={closeModal}
        onDismiss={() => {
          dismissUpdateVersion(update.version);
          setUpdate(null);
          closeModal();
        }}
      />
    );
  };

  return (
    <div className="flex items-center justify-between gap-2 border-t border-rule bg-paper-muted px-4 text-sm">
      <span role="status" className="min-w-0 break-words text-ink-body">
        {update.forceUpdate ? '需要更新至' : '发现新版本'} {update.version}
      </span>
      <Button type="button" variant="ghost" className="-mr-2 min-h-12 shrink-0" onClick={viewUpdate}>
        查看更新
      </Button>
    </div>
  );
}
