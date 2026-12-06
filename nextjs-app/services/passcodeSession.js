export const PASSCODE_STORAGE_KEY = 'aitask_access_passcode';
export const PASSCODE_REQUIRED_EVENT = 'aitask:passcode-required';

export const getStoredPasscode = () => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return '';
  }
  const raw = window.localStorage.getItem(PASSCODE_STORAGE_KEY);
  return typeof raw === 'string' ? raw.trim() : '';
};

export const setStoredPasscode = (passcode) => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  const trimmed = typeof passcode === 'string' ? passcode.trim() : '';
  if (!trimmed) {
    window.localStorage.removeItem(PASSCODE_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(PASSCODE_STORAGE_KEY, trimmed);
};

export const clearStoredPasscode = () => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  window.localStorage.removeItem(PASSCODE_STORAGE_KEY);
};

export const notifyPasscodeRequired = (detail = {}) => {
  if (typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(new CustomEvent(PASSCODE_REQUIRED_EVENT, { detail }));
};
