'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FiMenu, FiX } from 'react-icons/fi';
import { useLayout } from '@/context/LayoutContext';
import GlobalNav from './GlobalNav';

export default function Sidebar() {
  const { sidebarContent, sidebarScope } = useLayout();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const SidebarContentComponent = sidebarContent?.component;
  const sidebarContentProps = sidebarContent?.props || {};
  const ScopeWrapper = sidebarScope || React.Fragment;

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  return (
    <aside className="border-b border-rule bg-paper px-4 py-2.5 md:px-6 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-4 lg:py-8 xl:px-6">
      <div className="flex items-center justify-between gap-4 lg:block lg:border-b lg:border-rule lg:pb-4">
        <Link href="/" className="group flex items-baseline gap-2 focus-visible:outline-none lg:block">
          <span className="block font-display text-xl font-semibold tracking-tight text-ink transition-colors group-hover:text-ink-body lg:text-2xl">
            PathWise
          </span>
          <span className="block font-sans text-[11px] tracking-[0.04em] text-ink-muted lg:mt-1 lg:text-xs">
            个人规划与执行
          </span>
        </Link>

        <div className="flex items-center gap-2 lg:hidden">
          <Link
            href="/m"
            className="inline-flex items-center rounded-lg border border-seal/35 bg-seal-soft px-2.5 py-1.5 text-xs font-medium text-seal transition-colors hover:bg-seal-soft/80"
          >
            移动版
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="sidebar-nav-drawer"
            aria-label={mobileOpen ? '收起导航菜单' : '展开导航菜单'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-paper-muted"
          >
            {mobileOpen ? <FiX className="h-3.5 w-3.5" /> : <FiMenu className="h-3.5 w-3.5" />}
            <span>{mobileOpen ? '收起' : '导航'}</span>
          </button>
        </div>
      </div>

      <nav
        id="sidebar-nav-drawer"
        aria-label="侧栏导航"
        className={mobileOpen ? 'mt-5 block min-w-0 lg:mt-6 lg:block' : 'hidden min-w-0 lg:mt-6 lg:block'}
      >
        <ScopeWrapper>
          {SidebarContentComponent ? <SidebarContentComponent {...sidebarContentProps} /> : <GlobalNav />}
        </ScopeWrapper>
      </nav>
    </aside>
  );
}
