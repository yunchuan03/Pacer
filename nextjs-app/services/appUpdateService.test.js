import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeviceRequest } from '@/mobile-app/localApi';
import { checkForAppUpdate, compareVersions, dismissUpdateVersion, isUpdateAvailable } from './appUpdateService';
import { setDeviceEndpoints } from './deviceEndpoints';
import { setDeviceWorkspaceTransport } from './http';

const current = { version: '1.0.0', versionCode: 1 };
const release = {
  latest_version: '1.1.0',
  latest_version_code: 2,
  min_supported_version_code: 1,
  download_url: 'https://example.com/pathwise.apk',
  release_notes: '改进离线体验',
};

describe('版本优先级', () => {
  it('按 SemVer 比较数字、预发布标识和构建元数据', () => {
    expect(compareVersions('1.10.0', '1.2.0')).toBe(1);
    expect(compareVersions('1.0', '1.0.0+build.2')).toBe(0);
    expect(compareVersions('1.0.0-rc.2', '1.0.0-rc.10')).toBe(-1);
    expect(compareVersions('1.0.0-1', '1.0.0-rc')).toBe(-1);
    expect(compareVersions('1.0.0-rc', '1.0.0-rc.1')).toBe(-1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBe(-1);
  });

  it('支持构建号、版本号回退和最低支持版本', () => {
    expect(isUpdateAvailable(current, { latest_version_code: '2' })).toEqual({
      updateAvailable: true, forceUpdate: false,
    });
    expect(isUpdateAvailable({}, {})).toEqual({ updateAvailable: false, forceUpdate: false });
    expect(isUpdateAvailable(current, { latest_version: '1.1.0' }).updateAvailable).toBe(true);
    expect(isUpdateAvailable(current, { ...release, latest_version_code: 1 }).updateAvailable).toBe(true);
    expect(isUpdateAvailable({ version: '0.9.0', versionCode: 3 }, release).updateAvailable).toBe(false);
    expect(isUpdateAvailable(current, { ...release, min_supported_version_code: 2 })).toEqual({
      updateAvailable: true, forceUpdate: true,
    });
  });
});

describe('检查更新', () => {
  const day = 24 * 60 * 60 * 1000;
  const fetchRelease = vi.fn();
  let online;

  beforeEach(() => {
    localStorage.clear();
    online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '1.0.0');
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION_CODE', '1');
    vi.stubEnv('NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL', '');
    fetchRelease.mockReset().mockResolvedValue({ ok: true, json: async () => release });
    vi.stubGlobal('fetch', fetchRelease);
  });

  afterEach(() => {
    setDeviceEndpoints(undefined);
    setDeviceWorkspaceTransport(undefined);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('发现新版本并在 24 小时内只跳过自动检查', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(day);
    const [first, duplicate] = await Promise.all([checkForAppUpdate(), checkForAppUpdate()]);
    expect(first).toMatchObject({ status: 'available', current, remote: release, version: '1.1.0' });
    expect(duplicate).toEqual(first);
    now.mockReturnValue(2 * day - 1);
    expect(await checkForAppUpdate()).toEqual({ status: 'throttled' });
    expect(fetchRelease).toHaveBeenCalledTimes(1);
    now.mockReturnValue(2 * day);
    expect((await checkForAppUpdate()).status).toBe('available');
    expect((await checkForAppUpdate({ force: true })).status).toBe('available');
    expect(fetchRelease).toHaveBeenCalledTimes(3);
  });

  it('自动跳过已忽略版本，手动检查仍可显示', async () => {
    dismissUpdateVersion('1.1.0');
    dismissUpdateVersion('1.0.1');
    expect((await checkForAppUpdate()).status).toBe('dismissed');
    expect((await checkForAppUpdate({ force: true })).status).toBe('available');
  });

  it('当前为默认发布版本时显示已是最新版本', async () => {
    fetchRelease.mockResolvedValue({
      ok: true,
      json: async () => ({ ...release, latest_version: '1.0.0', latest_version_code: 1, download_url: null }),
    });
    expect(await checkForAppUpdate()).toMatchObject({ status: 'up-to-date', current });
  });

  it('服务器仅提供构建号时仍可识别更新', async () => {
    fetchRelease.mockResolvedValue({ ok: true, json: async () => ({ latest_version_code: 2 }) });
    expect(await checkForAppUpdate()).toMatchObject({ status: 'available', version: '2' });
  });

  it('离线时保留当前版本信息并在恢复联网后允许重试', async () => {
    online.mockReturnValue(false);
    expect(await checkForAppUpdate()).toMatchObject({ status: 'error', reason: 'offline', current });
    expect(fetchRelease).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    expect((await checkForAppUpdate()).status).toBe('available');
  });

  it('本机工作区未关联云端时提供独立的状态反馈', async () => {
    setDeviceWorkspaceTransport(createDeviceRequest());
    expect(await checkForAppUpdate()).toMatchObject({ status: 'error', reason: 'unconfigured', current });
    expect(fetchRelease).not.toHaveBeenCalled();

    setDeviceEndpoints({ apiUrl: 'https://example.com', passcode: 'test-passcode' });
    expect((await checkForAppUpdate()).status).toBe('available');
    expect(fetchRelease).toHaveBeenCalledWith('https://example.com/app/version', {
      cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal),
    });
  });

  it('本机接口离线时直接返回内置版本', async () => {
    online.mockReturnValue(false);
    setDeviceEndpoints({ apiUrl: 'https://example.com' });
    expect(await createDeviceRequest()('/app/version')).toEqual({
      data: {
        latest_version: current.version,
        latest_version_code: current.versionCode,
        min_supported_version_code: current.versionCode,
        download_url: null,
        release_notes: '',
      },
      error: null,
      versionCheckUnavailable: 'offline',
    });
    expect(fetchRelease).not.toHaveBeenCalled();
  });

  it('本机工作台独立读取发布清单，无需工作区 API 或凭据', async () => {
    const manifestUrl = 'https://raw.githubusercontent.com/example/pacer-releases/main/android.json';
    vi.stubEnv('NEXT_PUBLIC_APP_RELEASE_MANIFEST_URL', manifestUrl);
    setDeviceEndpoints({ provider: 'supabase', passcode: 'test-passcode' });
    setDeviceWorkspaceTransport(createDeviceRequest());

    expect(await checkForAppUpdate({ force: true })).toMatchObject({ status: 'available', remote: release });
    expect(fetchRelease).toHaveBeenCalledTimes(1);
    expect(fetchRelease).toHaveBeenCalledWith(manifestUrl, {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
    });

    fetchRelease.mockResolvedValueOnce({ ok: true, json: async () => ({ ...release, download_url: 'http://example.com/pacer.apk' }) });
    expect(await checkForAppUpdate({ force: true })).toMatchObject({ status: 'error', reason: 'network', current });
  });

  it('网络异常时返回错误且允许重试', async () => {
    setDeviceWorkspaceTransport(vi.fn().mockRejectedValueOnce(new TypeError('服务器暂不可达')));
    expect(await checkForAppUpdate()).toMatchObject({ status: 'error', reason: 'network', current });
    setDeviceWorkspaceTransport(undefined);
    expect((await checkForAppUpdate()).status).toBe('available');
  });
});
