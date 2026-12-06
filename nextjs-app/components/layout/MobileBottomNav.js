'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { FiCalendar, FiFeather, FiFolder, FiSliders } from 'react-icons/fi';
import { cn } from '@/utils/cn';

export const MOBILE_NAV_ITEMS = [
  { key: 'workbench', label: '工作台', href: '/', icon: FiFolder },
  { key: 'triage', label: '灵感速记', href: '/create?mode=triage', matchPath: '/create', icon: FiFeather },
  { key: 'schedule', label: '今日日程', href: '/schedule', icon: FiCalendar },
  { key: 'settings', label: '设置', href: '/settings', icon: FiSliders },
];

export default function MobileBottomNav() {
  const pathname = usePathname() || '/';
  const searchParams = useSearchParams();
  const mode = searchParams?.get('mode');

  const isItemActive = (item) => {
    const targetPath = item.matchPath || item.href;
    if (targetPath === '/') {
      return pathname === '/' || pathname.startsWith('/projects/');
    }
    if (targetPath === '/create') {
      return pathname === '/create' || pathname.startsWith('/create/') || Boolean(mode && pathname === '/create');
    }
    return pathname === targetPath || pathname.startsWith(`${targetPath}/`);
  };

  return (
    <nav
      aria-label="移动端底部导航"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-paper/95 backdrop-blur-md lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {MOBILE_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isItemActive(item);
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-medium transition-colors',
                  active ? 'text-seal' : 'text-ink-muted hover:text-ink'
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-11 items-center justify-center rounded-full transition-colors',
                    active ? 'bg-seal-soft text-seal' : 'text-current'
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="leading-none">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
