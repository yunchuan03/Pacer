export const DEFAULT_USER_ID = 1;

export const USER_ID_STORAGE_KEYS = ['user_id', 'userId', 'x_user_id', 'X-User-Id'];

export const getCurrentUserId = () => {
  if (typeof window !== 'undefined' && window.localStorage) {
    for (const key of USER_ID_STORAGE_KEYS) {
      const value = window.localStorage.getItem(key);
      if (value !== null && value !== undefined && `${value}`.trim() !== '') {
        const parsed = parseInt(value, 10);
        if (!Number.isNaN(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }
  }
  return DEFAULT_USER_ID;
};
