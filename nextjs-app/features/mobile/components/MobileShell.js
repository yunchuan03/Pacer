'use client';

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  FiCalendar,
  FiChevronLeft,
  FiEdit3,
  FiFolder,
  FiMessageCircle,
  FiMonitor,
  FiSliders,
  FiWifiOff,
} from 'react-icons/fi';
import { useModal } from '@/context/ModalContext';
import {
  configureNativeStatusBar,
  subscribeAndroidBackButton,
} from '@/services/nativeBridge';
import { cn } from '@/utils/cn';
import useForegroundSync from '@/hooks/useForegroundSync';
import { getPendingCloudWriteCount, subscribePendingCloudWrites } from '@/services/syncService';
import AppUpdateBanner from './AppUpdateBanner';

export const MOBILE_APP_TABS = [
  { key: 'today', label: '今日', href: '/m', icon: FiCalendar },
  { key: 'inspirations', label: '速记', href: '/m/inspirations', icon: FiEdit3 },
  { key: 'assistant', label: '助手', href: '/m/triage', icon: FiMessageCircle },
  { key: 'projects', label: '项目', href: '/m/projects', icon: FiFolder },
  { key: 'settings', label: '设置', href: '/m/settings', icon: FiSliders },
];

// 中间「助手」Tab 作为统一入口，给图标胶囊一点视觉锚点，但保持整体克制
const TAB_ICON_BASE = 'flex h-7 w-12 items-center justify-center rounded-full transition-colors';
const TAB_ICON_ANCHOR = 'h-8 w-12 border border-rule/70 bg-paper-muted/60';
const noCloudWrites = () => 0;
const ignoreCloudWrites = () => () => {};

function resolveHeaderMeta(pathname, appName) {
  if (pathname === '/m' || pathname === '/m/') {
    return { title: appName, subtitle: '今日安排', desktopHref: '/schedule', backHref: null };
  }
  if (pathname === '/m/triage' || pathname.startsWith('/m/triage/')) {
    return { title: 'AI 助手', subtitle: '对话、整理与立项', desktopHref: '/create?mode=triage', backHref: null };
  }
  if (pathname === '/m/inspirations') {
    return { title: '速记', subtitle: '随时记录碎片想法', desktopHref: '/inspirations', backHref: null };
  }
  if (pathname.startsWith('/m/projects/')) {
    return { title: '项目推进', subtitle: '任务与阶段', desktopHref: pathname.replace(/^\/m/, ''), backHref: '/m/projects' };
  }
  if (pathname.startsWith('/m/projects')) {
    return { title: '项目', subtitle: '目标与进度', desktopHref: '/', backHref: null };
  }
  if (pathname.startsWith('/m/settings')) {
    return { title: '设置', subtitle: '偏好与 AI 配置', desktopHref: '/settings', backHref: null };
  }
  return { title: appName, subtitle: '', desktopHref: '/', backHref: null };
}

export default function MobileShell({
  children, deviceWorkspace = false, deviceSyncLabel = '仅存本机', deviceChat = true, onSyncStatusClick,
}) {
  const pathname = usePathname() || '/m';
  const { isOpen, modalContent, closeModal } = useModal();
  const [isOffline, setIsOffline] = useState(false);
  const [cloudReachable, setCloudReachable] = useState(null);
  const pendingWrites = useSyncExternalStore(
    deviceWorkspace ? ignoreCloudWrites : subscribePendingCloudWrites,
    deviceWorkspace ? noCloudWrites : getPendingCloudWriteCount,
    noCloudWrites
  );
  useForegroundSync(undefined, { enabled: !deviceWorkspace, pollIntervalMs: 8000, onAvailabilityChange: setCloudReachable });
  const syncLabel = deviceWorkspace ? deviceSyncLabel : isOffline
    ? '离线'
    : pendingWrites > 0
      ? '草稿待同步'
      : cloudReachable === null
        ? '连接中'
        : cloudReachable ? '云端已连接' : '云端不可达';

  const headerMeta = resolveHeaderMeta(pathname, deviceWorkspace ? '步调' : 'PathWise');
  const isFullHeightChat = pathname.startsWith('/m/triage') && (!deviceWorkspace || deviceChat);

  useEffect(() => {
    if (deviceWorkspace || typeof window === 'undefined' || typeof navigator === 'undefined') {
      return undefined;
    }
    setIsOffline(navigator.onLine === false);
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [deviceWorkspace]);

  useEffect(() => {
    void configureNativeStatusBar();
    return subscribeAndroidBackButton(({ canGoBack, exitApp }) => {
      if (isOpen) {
        closeModal?.();
        return;
      }
      if (pathname !== '/m' && pathname !== '/m/' && canGoBack && window.history.length > 1) {
        window.history.back();
        return;
      }
      exitApp?.();
    });
  }, [isOpen, closeModal, pathname]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeModal?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeModal]);

  const isTabActive = (tab) => {
    if (tab.href === '/m') {
      return pathname === '/m' || pathname === '/m/';
    }
    return pathname === tab.href || pathname.startsWith(`${tab.href}/`);
  };

  const syncStatus = (
    <span
      role="status"
      className="inline-flex max-w-[50vw] items-center gap-1 rounded-full border border-rule bg-paper-muted/70 px-2 py-0.5 text-[11px] text-ink-muted"
    >
      <span
        aria-hidden="true"
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          isOffline || cloudReachable === false ? 'bg-seal' : 'bg-moss'
        )}
      />
      <span className="truncate">{syncLabel}</span>
    </span>
  );

  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-lg flex-col bg-paper text-ink-body',
        isFullHeightChat
          ? 'h-screen overflow-hidden supports-[height:100dvh]:h-[100dvh]'
          : 'min-h-screen supports-[height:100dvh]:min-h-[100dvh]'
      )}
    >
      {/* 顶部安全区 App Bar */}
      <header
        className={cn(
          'z-30 border-b border-rule bg-paper/95 backdrop-blur-md',
          isFullHeightChat ? 'relative shrink-0' : 'sticky top-0'
        )}
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="flex h-12 items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {headerMeta.backHref ? (
              <Link
                href={headerMeta.backHref}
                aria-label="返回项目列表"
                className="-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink hover:bg-paper-muted"
              >
                <FiChevronLeft className="h-5 w-5" aria-hidden="true" />
              </Link>
            ) : null}
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="truncate font-display text-lg font-semibold tracking-tight text-ink">
                {headerMeta.title}
              </span>
              {headerMeta.subtitle ? (
                <span className="truncate text-[11px] text-ink-muted">{headerMeta.subtitle}</span>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onSyncStatusClick ? (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={onSyncStatusClick}
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg active:bg-paper-muted"
              >
                {syncStatus}
              </button>
            ) : syncStatus}

            {!deviceWorkspace ? <Link
              href={headerMeta.desktopHref}
              aria-label="切换桌面版"
              title="切换桌面版"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-rule/80 bg-paper text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink"
            >
              <FiMonitor className="h-4 w-4" aria-hidden="true" />
            </Link> : null}
          </div>
        </div>

        {isOffline && !deviceWorkspace ? (
          <div
            role="status"
            className="flex items-center justify-center gap-1.5 border-t border-seal/20 bg-seal-soft px-4 py-1.5 text-xs text-seal"
          >
            <FiWifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>当前处于离线状态。已保存的草稿将在联网后重试同步。</span>
          </div>
        ) : null}
        <AppUpdateBanner />
      </header>

      {/* 主内容视口 */}
      <main
        className={cn(
          'flex min-w-0 flex-1 flex-col',
          isFullHeightChat ? 'min-h-0 overflow-hidden px-3 pt-2 pb-1.5' : 'px-4 pt-4 pb-24'
        )}
      >
        {children}
      </main>

      {/* 底部 5 Tab 原生风格导航栏 */}
      <nav
        aria-label="移动版底部导航"
        className={cn(
          'z-40 border-t border-rule bg-paper/95 backdrop-blur-md',
          isFullHeightChat ? 'relative shrink-0' : 'fixed inset-x-0 bottom-0'
        )}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <ul className="mx-auto grid max-w-lg grid-cols-5">
          {MOBILE_APP_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = isTabActive(tab);
            return (
              <li key={tab.key}>
                <Link
                  href={tab.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-medium transition-colors',
                    active ? 'text-seal' : 'text-ink-muted hover:text-ink'
                  )}
                >
                  <span
                    className={cn(
                      TAB_ICON_BASE,
                      tab.key === 'assistant' && TAB_ICON_ANCHOR,
                      active
                        ? 'bg-seal-soft text-seal'
                        : 'text-current'
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="leading-none">{tab.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* 全局 Modal 在移动壳内以底部抽屉容器呈现，防止内容溢出 */}
      {isOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-3 backdrop-blur-[1px] sm:items-center"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closeModal?.();
            }
          }}
        >
          <div className="max-h-[85dvh] w-full max-w-lg overflow-y-auto">{modalContent}</div>
        </div>
      ) : null}
    </div>
  );
}
