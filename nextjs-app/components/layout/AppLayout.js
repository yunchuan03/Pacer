'use client';

import React, { Suspense, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useOptionalLayout } from '@/context/LayoutContext';
import Sidebar from './Sidebar';
import RightSidebar from './RightSidebar';
import MobileBottomNav from './MobileBottomNav';
import { useModal } from '@/context/ModalContext';

export default function AppLayout({ children }) {
  const { isOpen, modalContent, closeModal } = useModal();
  const layout = useOptionalLayout();
  const showAside = usePathname() !== '/schedule' || layout?.showRightSidebar;
  const gridColumns = showAside
    ? 'lg:grid-cols-[clamp(9rem,16vw,15rem)_minmax(0,1fr)_clamp(15rem,24vw,22rem)]'
    : 'lg:grid-cols-[clamp(9rem,16vw,15rem)_minmax(0,1fr)]';

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeModal?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, closeModal]);

  return (
    <>
      <div className={`min-h-screen bg-paper text-ink-body lg:grid ${gridColumns}`}>
        <Sidebar />
        <main className="min-w-0 border-t border-rule px-4 py-5 pb-24 md:px-6 lg:border-t-0 lg:border-l lg:py-8 lg:pb-8 xl:px-8">
          <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-6xl flex-col">
            {children}
          </div>
        </main>
        {showAside ? <RightSidebar /> : null}
      </div>

      <Suspense fallback={null}>
        <MobileBottomNav />
      </Suspense>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeModal?.();
            }
          }}
        >
          {modalContent}
        </div>
      )}
    </>
  );
}
