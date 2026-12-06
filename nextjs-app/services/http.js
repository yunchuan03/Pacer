import { DEFAULT_USER_ID, getCurrentUserId } from './userSession';
import {
  clearStoredPasscode,
  getStoredPasscode,
  notifyPasscodeRequired,
} from './passcodeSession';

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
export { DEFAULT_USER_ID };

export const getConfiguredUserId = getCurrentUserId;

let deviceRequest;
export const setDeviceWorkspaceTransport = (request) => { deviceRequest = request; };
export const getDeviceWorkspaceTransport = () => deviceRequest;

export const buildBackendHeaders = (extraHeaders = {}) => {
  const headers = {
    'Content-Type': 'application/json',
    'X-User-Id': String(getConfiguredUserId()),
    ...extraHeaders,
  };
  const passcode = getStoredPasscode();
  if (passcode && !headers['X-Access-Passcode'] && !headers['x-access-passcode']) {
    headers['X-Access-Passcode'] = passcode;
  }
  return headers;
};

export const apiRequest = async (url, options = {}) => {
  if (deviceRequest) return deviceRequest(url, options);
  try {
    const { params, ...requestOptions } = options;
    const queryString = params
      ? new URLSearchParams(
          Object.entries(params).filter(([, value]) => value !== undefined && value !== null)
        ).toString()
      : '';
    const separator = url.includes('?') ? '&' : '?';
    const fetchUrl = `${API_BASE_URL}${url}${queryString ? `${separator}${queryString}` : ''}`;

    const response = await fetch(fetchUrl, {
      ...requestOptions,
      headers: buildBackendHeaders(requestOptions.headers),
    });

    if (response.ok) {
      if (response.status === 204) {
        return { data: null, error: null };
      }
      const data = await response.json();
      return { data, error: null };
    }

    const errorData = await response.json().catch(() => ({
      detail: `HTTP Error: ${response.status}. No error details provided.`,
    }));

    if (response.status === 401 && errorData?.code === 'PASSCODE_REQUIRED') {
      clearStoredPasscode();
      notifyPasscodeRequired({ url, detail: errorData.detail });
    }

    console.warn('API request failed with status', response.status, ':', errorData.detail);
    return { data: null, error: errorData.detail };
  } catch (networkError) {
    console.error('API Network Error:', networkError);
    return { data: null, error: 'Network error. Please check your connection.' };
  }
};

export const getPasscodeStatus = async () =>
  apiRequest('/auth/passcode/status', { method: 'GET' });

export const verifyAccessPasscode = async (passcode) =>
  apiRequest('/auth/passcode/verify', {
    method: 'POST',
    body: JSON.stringify({ passcode }),
  });

export const unwrapApiResult = (result, fallbackMessage = '请求失败') => {
  if (result?.error) {
    throw new Error(result.error);
  }
  if (!result || typeof result !== 'object' || !('data' in result)) {
    throw new Error(fallbackMessage);
  }
  return result.data;
};

export const expectApiSuccess = async (requestPromise, fallbackMessage = '请求失败') =>
  unwrapApiResult(await requestPromise, fallbackMessage);
