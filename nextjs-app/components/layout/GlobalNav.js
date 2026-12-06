'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { cn } from '@/utils/cn';

export const GLOBAL_NAV_ITEMS = [
  { label: '工作台', href: '/' },
  { label: '创建计划', href: '/create' },
  { label: '灵感碎片', href: '/inspirations' },
  { label: '日程', href: '/schedule' },
  { label: '设置', href: '/settings' },
];

export function GlobalNav({ className = '', onNavigate }) {
  const pathname = usePathname() || '/';
  const router = useRouter();

  const handlePrefetch = (href) => {
    if (href !== pathname && typeof router?.prefetch === 'function') {
      router.prefetch(href);
    }
  };

  const isItemActive = (href) => {
    if (href === '/') {
      return pathname === '/';
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <ul className={cn('space-y-1', className)}>
      {GLOBAL_NAV_ITEMS.map((item) => {
        const active = isItemActive(item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              prefetch
              onMouseEnter={() => handlePrefetch(item.href)}
              onFocus={() => handlePrefetch(item.href)}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'block rounded-r-md border-b border-rule py-2.5 pl-3 pr-2 text-sm transition-colors',
                active
                  ? 'border-l-2 border-l-seal bg-paper-muted/60 font-medium text-ink'
                  : 'border-l-2 border-l-transparent text-ink-body hover:bg-paper-muted/40 hover:text-ink'
              )}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default GlobalNav;
