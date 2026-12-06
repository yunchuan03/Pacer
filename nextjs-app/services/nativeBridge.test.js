import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockIsNativePlatform,
  mockGetPlatform,
  mockSetOverlaysWebView,
  mockSetBackgroundColor,
  mockSetStyle,
  mockImpact,
  mockNotification,
  mockAddListener,
  mockGetInfo,
  mockOpenUrl,
  mockCheckPermissions,
  mockSchedule,
} = vi.hoisted(() => ({
  mockIsNativePlatform: vi.fn(),
  mockGetPlatform: vi.fn(),
  mockSetOverlaysWebView: vi.fn(),
  mockSetBackgroundColor: vi.fn(),
  mockSetStyle: vi.fn(),
  mockImpact: vi.fn(),
  mockNotification: vi.fn(),
  mockAddListener: vi.fn(),
  mockGetInfo: vi.fn(),
  mockOpenUrl: vi.fn(),
  mockCheckPermissions: vi.fn(),
  mockSchedule: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: mockIsNativePlatform,
    getPlatform: mockGetPlatform,
  },
}));

vi.mock('@capacitor/status-bar', () => ({
  Style: { Light: 'LIGHT', Dark: 'DARK' },
  StatusBar: {
    setOverlaysWebView: mockSetOverlaysWebView,
    setBackgroundColor: mockSetBackgroundColor,
    setStyle: mockSetStyle,
  },
}));

vi.mock('@capacitor/haptics', () => ({
  ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM' },
  NotificationType: { Success: 'SUCCESS', Warning: 'WARNING' },
  Haptics: {
    impact: mockImpact,
    notification: mockNotification,
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: mockAddListener,
    getInfo: mockGetInfo,
    exitApp: vi.fn(),
  },
}));

vi.mock('@capacitor/app-launcher', () => ({ AppLauncher: { openUrl: mockOpenUrl } }));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: mockCheckPermissions,
    requestPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
    schedule: mockSchedule,
    cancel: vi.fn(),
  },
}));

import {
  configureNativeStatusBar,
  getAppVersionInfo,
  isNativeCapacitor,
  openExternalUrl,
  scheduleLocalReminder,
  subscribeNativeAppResume,
  triggerHaptic,
} from './nativeBridge';

describe('nativeBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsNativePlatform.mockReturnValue(false);
    mockGetPlatform.mockReturnValue('web');
  });

  it('safely degrades as no-op on standard web browsers', async () => {
    expect(isNativeCapacitor()).toBe(false);
    expect(await configureNativeStatusBar()).toBe(false);
    expect(await triggerHaptic('success')).toBe(false);
    expect(
      await scheduleLocalReminder({
        id: 1,
        title: '专注提醒',
        at: new Date(Date.now() + 60000),
      })
    ).toBe(false);
    expect(mockSetBackgroundColor).not.toHaveBeenCalled();
    expect(mockNotification).not.toHaveBeenCalled();
  });

  it('网页使用构建时版本，原生容器使用安装包版本', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '1.1.0');
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION_CODE', '12');
    try {
      expect(await getAppVersionInfo()).toEqual({ version: '1.1.0', versionCode: 12, platform: 'web' });
      mockIsNativePlatform.mockReturnValue(true);
      mockGetPlatform.mockReturnValue('android');
      mockGetInfo.mockResolvedValue({ version: '1.2.0', build: '13' });
      expect(await getAppVersionInfo()).toEqual({ version: '1.2.0', versionCode: 13, platform: 'android' });
      mockGetInfo.mockRejectedValueOnce(new Error('插件不可用'));
      expect(await getAppVersionInfo()).toEqual({ version: '1.1.0', versionCode: 12, platform: 'android' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('拒绝不安全的链接并使用相应平台打开 HTTP(S) 链接', async () => {
    const openTab = vi.spyOn(window, 'open').mockImplementation(() => null);
    const url = 'https://example.com/pathwise.apk';
    try {
      for (const unsafe of ['javascript:alert(1)', '//example.com/file', 'https://', 'https://name@example.com/']) {
        expect(await openExternalUrl(unsafe)).toBe(false);
      }
      expect(openTab).not.toHaveBeenCalled();
      expect(await openExternalUrl(url)).toBe(true);
      expect(openTab).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');

      mockIsNativePlatform.mockReturnValue(true);
      mockOpenUrl.mockResolvedValue({ completed: true });
      expect(await openExternalUrl(url)).toBe(true);
      expect(mockOpenUrl).toHaveBeenCalledWith({ url });
    } finally {
      openTab.mockRestore();
    }
  });

  it('invokes StatusBar, Haptics, App resume, and LocalNotifications inside Capacitor Android', async () => {
    mockIsNativePlatform.mockReturnValue(true);
    mockGetPlatform.mockReturnValue('android');
    mockCheckPermissions.mockResolvedValue({ display: 'granted' });

    const removeMock = vi.fn();
    mockAddListener.mockImplementation(async (_event, cb) => {
      cb({ isActive: true });
      return { remove: removeMock };
    });

    expect(await configureNativeStatusBar()).toBe(true);
    expect(mockSetBackgroundColor).toHaveBeenCalledWith({ color: '#FCFBF8' });
    expect(mockSetStyle).toHaveBeenCalledWith({ style: 'LIGHT' });

    expect(await triggerHaptic('success')).toBe(true);
    expect(mockNotification).toHaveBeenCalledWith({ type: 'SUCCESS' });

    expect(await triggerHaptic('light')).toBe(true);
    expect(mockImpact).toHaveBeenCalledWith({ style: 'LIGHT' });

    const onResume = vi.fn();
    const unsub = subscribeNativeAppResume(onResume);
    await vi.waitFor(() => {
      expect(onResume).toHaveBeenCalledTimes(1);
    });
    unsub();

    const scheduled = await scheduleLocalReminder({
      id: 42,
      title: '开始晚间专注',
      at: new Date(Date.now() + 60000),
    });
    expect(scheduled).toBe(true);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
  });
});
