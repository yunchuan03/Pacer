import { useState, useEffect, useCallback, useRef } from 'react';
import { apiRequest } from '@/services/http';
import { getCurrentUserId } from '@/services/userSession';

const isNotFoundError = (message) => {
  const normalized = String(message || '').toLowerCase();
  return (
    normalized.includes('404') ||
    normalized.includes('not found') ||
    normalized.includes('未找到')
  );
};

export const useUserPreferencesV2 = () => {
  const [preferences, setPreferences] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const requestId = useRef(0);

  const createDefaultPreferences = useCallback(async () => {
    try {
      const defaultData = {
        user_id: getCurrentUserId(),
        daily_preferences: [],
        default_task_duration: 1.0,
        auto_schedule_enabled: true,
      };

      const { data, error: requestError } = await apiRequest('/user-preferences-v2/', {
        method: 'POST',
        body: JSON.stringify(defaultData),
      });

      if (requestError) {
        throw new Error(requestError);
      }

      return data;
    } catch (err) {
      console.error('Failed to create default preferences:', err);
      throw err;
    }
  }, []);

  const fetchPreferences = useCallback(async ({ silent = false } = {}) => {
    const id = ++requestId.current;
    try {
      if (!silent) setIsLoading(true);
      setError(null);

      const { data, error: requestError } = await apiRequest('/user-preferences-v2/', {
        method: 'GET',
      });

      if (id !== requestId.current) return false;
      if (requestError) {
        if (isNotFoundError(requestError)) {
          if (silent) return false;
          const defaultPrefs = await createDefaultPreferences();
          if (id !== requestId.current) return false;
          setPreferences(defaultPrefs);
          return;
        }
        throw new Error(requestError);
      }

      setPreferences(data);
    } catch (err) {
      if (!silent) setError(err.message);
      console.error('Failed to fetch user preferences V2:', err);
      return false;
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [createDefaultPreferences]);

  const updatePreferences = useCallback(async (updatedPrefs) => {
    try {
      const { data, error: requestError } = await apiRequest('/user-preferences-v2/', {
        method: 'PUT',
        body: JSON.stringify(updatedPrefs),
      });

      if (requestError) {
        throw new Error(requestError);
      }

      requestId.current++;
      setPreferences(data);
      return data;
    } catch (err) {
      console.error('Failed to update user preferences V2:', err);
      throw err;
    }
  }, []);

  const updateDayPreferences = useCallback(
    async (dayOfWeek, dayPrefs) => {
      if (!preferences) return;

      const updatedDailyPrefs = preferences.daily_preferences.map((pref) =>
        pref.day_of_week === dayOfWeek ? { ...pref, ...dayPrefs } : pref
      );

      const updatedPrefs = {
        ...preferences,
        daily_preferences: updatedDailyPrefs,
      };

      return await updatePreferences(updatedPrefs);
    },
    [preferences, updatePreferences]
  );

  const addWorkSlot = useCallback(
    async (dayOfWeek, workSlot) => {
      if (!preferences) return;

      const dayPref = preferences.daily_preferences.find((p) => p.day_of_week === dayOfWeek);
      if (!dayPref) return;

      const updatedWorkSlots = [...(dayPref.work_slots || []), workSlot];
      return await updateDayPreferences(dayOfWeek, { work_slots: updatedWorkSlots });
    },
    [preferences, updateDayPreferences]
  );

  const removeWorkSlot = useCallback(
    async (dayOfWeek, slotIndex) => {
      if (!preferences) return;

      const dayPref = preferences.daily_preferences.find((p) => p.day_of_week === dayOfWeek);
      if (!dayPref) return;

      const updatedWorkSlots = dayPref.work_slots.filter((_, index) => index !== slotIndex);
      return await updateDayPreferences(dayOfWeek, { work_slots: updatedWorkSlots });
    },
    [preferences, updateDayPreferences]
  );

  const addBreakSlot = useCallback(
    async (dayOfWeek, breakSlot) => {
      if (!preferences) return;

      const dayPref = preferences.daily_preferences.find((p) => p.day_of_week === dayOfWeek);
      if (!dayPref) return;

      const updatedBreakSlots = [...(dayPref.break_slots || []), breakSlot];
      return await updateDayPreferences(dayOfWeek, { break_slots: updatedBreakSlots });
    },
    [preferences, updateDayPreferences]
  );

  const removeBreakSlot = useCallback(
    async (dayOfWeek, slotIndex) => {
      if (!preferences) return;

      const dayPref = preferences.daily_preferences.find((p) => p.day_of_week === dayOfWeek);
      if (!dayPref) return;

      const updatedBreakSlots = dayPref.break_slots.filter((_, index) => index !== slotIndex);
      return await updateDayPreferences(dayOfWeek, { break_slots: updatedBreakSlots });
    },
    [preferences, updateDayPreferences]
  );

  useEffect(() => {
    fetchPreferences();
  }, [fetchPreferences]);

  return {
    preferences,
    setPreferences,
    isLoading,
    error,
    updatePreferences,
    updateDayPreferences,
    addWorkSlot,
    removeWorkSlot,
    addBreakSlot,
    removeBreakSlot,
    refetch: fetchPreferences,
  };
};
