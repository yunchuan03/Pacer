/**
 * Capacitor Android 原生能力统一薄桥接层。
 *
 * 设计要点（低耦合高内聚）：
 * - 仅在运行于 Capacitor 原生容器内时按需动态导入插件，普通桌面/手机浏览器和 SSR 零负担、零报错；
 * - 统一收口状态栏纸面配色、触觉反馈、后台切回前台事件、Android 返回键与本地定时提醒。
 */

import { Capacitor } from '@capacitor/core';

const PAPER_BACKGROUND_COLOR = '#FCFBF8';

export function isNativeCapacitor() {
  try {
    return typeof window !== 'undefined' && Boolean(Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function getNativePlatform() {
  try {
    return Capacitor?.getPlatform?.() || 'web';
  } catch {
    return 'web';
  }
}

/** 读取安装包版本，网页与插件不可用时使用构建时版本。 */
export async function getAppVersionInfo() {
  const fallback = {
    version: process.env.NEXT_PUBLIC_APP_VERSION || '1.0.0',
    versionCode: Number(process.env.NEXT_PUBLIC_APP_VERSION_CODE || 1),
    platform: getNativePlatform(),
  };
  if (!isNativeCapacitor()) return fallback;

  try {
    const { App } = await import('@capacitor/app');
    const { version, build } = await App.getInfo();
    return {
      version: version || fallback.version,
      versionCode: build ? Number(build) || build : fallback.versionCode,
      platform: fallback.platform,
    };
  } catch {
    return fallback;
  }
}

/** 在系统浏览器或新标签页打开 HTTP(S) 链接。 */
export async function openExternalUrl(url) {
  if (typeof window === 'undefined' || typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    return false;
  }

  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return false;

    if (isNativeCapacitor()) {
      const { AppLauncher } = await import('@capacitor/app-launcher');
      const { completed } = await AppLauncher.openUrl({ url: parsed.href });
      return completed;
    }

    window.open(parsed.href, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

/**
 * 将 Android 状态栏配置为 Paper & Cadence 浅色纸面底 + 深色图标。
 */
export async function configureNativeStatusBar() {
  if (!isNativeCapacitor()) {
    return false;
  }
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setBackgroundColor({ color: PAPER_BACKGROUND_COLOR });
    await StatusBar.setStyle({ style: Style.Light });
    return true;
  } catch {
    return false;
  }
}

/**
 * 触发原生触觉反馈（打卡、任务勾选、速记提交）。
 * kind: 'light' | 'medium' | 'success' | 'warning'
 */
export async function triggerHaptic(kind = 'light') {
  if (!isNativeCapacitor()) {
    return false;
  }
  try {
    const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics');
    if (kind === 'success') {
      await Haptics.notification({ type: NotificationType.Success });
      return true;
    }
    if (kind === 'warning') {
      await Haptics.notification({ type: NotificationType.Warning });
      return true;
    }
    const style = kind === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light;
    await Haptics.impact({ style });
    return true;
  } catch {
    return false;
  }
}

/**
 * 订阅原生 App 从后台切回前台的事件，返回清理函数。
 */
export function subscribeNativeAppResume(onResume) {
  if (!isNativeCapacitor() || typeof onResume !== 'function') {
    return () => {};
  }
  let removed = false;
  let listenerHandle = null;

  void import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          onResume();
        }
      })
    )
    .then((handle) => {
      if (removed) {
        void handle?.remove?.();
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => {});

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove?.();
      listenerHandle = null;
    }
  };
}

/**
 * 订阅 Android 硬件/手势返回键。
 */
export function subscribeAndroidBackButton(onBack) {
  if (!isNativeCapacitor() || getNativePlatform() !== 'android' || typeof onBack !== 'function') {
    return () => {};
  }
  let removed = false;
  let listenerHandle = null;

  void import('@capacitor/app')
    .then(({ App }) =>
      App.addListener('backButton', (event) => {
        onBack({
          canGoBack: Boolean(event?.canGoBack),
          exitApp: () => App.exitApp?.(),
        });
      })
    )
    .then((handle) => {
      if (removed) {
        void handle?.remove?.();
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => {});

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove?.();
      listenerHandle = null;
    }
  };
}

/**
 * 调度本地通知提醒（用于专注/日程开始提醒）。
 */
export async function scheduleLocalReminder({ id, title, body = '', at }) {
  if (!isNativeCapacitor() || !title || !at) {
    return false;
  }
  const triggerAt = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(triggerAt.getTime()) || triggerAt.getTime() <= Date.now()) {
    return false;
  }
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const perm = await LocalNotifications.checkPermissions();
    if (perm?.display !== 'granted') {
      const requested = await LocalNotifications.requestPermissions();
      if (requested?.display !== 'granted') {
        return false;
      }
    }
    const numericId = Math.abs(Math.trunc(Number(id) || Date.now() % 2147483647)) || 1;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: numericId,
          title: String(title).slice(0, 80),
          body: String(body || '点击进入 PathWise 专注打卡').slice(0, 180),
          schedule: { at: triggerAt },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelLocalReminder(id) {
  if (!isNativeCapacitor() || !id) {
    return false;
  }
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.cancel({
      notifications: [{ id: Math.abs(Math.trunc(Number(id))) }],
    });
    return true;
  } catch {
    return false;
  }
}
