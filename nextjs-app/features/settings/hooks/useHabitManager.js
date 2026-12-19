import { useState, useEffect, useCallback, useRef } from 'react';
import useForegroundSync from '@/hooks/useForegroundSync';
import { getHabits, createHabit, deleteHabit, updateHabit as apiUpdateHabit } from '@/services/habitService';
import { getCurrentUserId } from '@/services/userSession';
import { getCachedView, setCachedView } from '@/utils/viewCache';

export const useHabitManager = () => {
  const cacheKey = `habits:u${getCurrentUserId()}`;
  const cachedInitial = getCachedView(cacheKey);
  const [habits, setHabits] = useState(() => cachedInitial || []);
  const [isLoading, setIsLoading] = useState(() => !cachedInitial);
  const [error, setError] = useState(null);
  const hasHabitsRef = useRef(Array.isArray(habits) && habits.length > 0);
  const requestId = useRef(0);
  hasHabitsRef.current = Array.isArray(habits) && habits.length > 0;

  const fetchHabits = useCallback(async ({ silent = false } = {}) => {
    const id = ++requestId.current;
    const showSpinner = !silent && !hasHabitsRef.current;
    try {
      if (showSpinner) {
        setIsLoading(true);
      }
      setError(null);
      const { data: habitsData, error: fetchError } = await getHabits();
      if (id !== requestId.current) return false;
      if (fetchError) {
        throw new Error(fetchError);
      }
      const nextHabits = habitsData || [];
      setCachedView(cacheKey, nextHabits);
      setHabits(nextHabits);
    } catch (err) {
      setError(err.message);
      console.error('Failed to fetch habits:', err);
      return false;
    } finally {
      if (showSpinner) {
        setIsLoading(false);
      }
    }
  }, [cacheKey]);

  useEffect(() => {
    fetchHabits();
  }, [fetchHabits]);
  useForegroundSync(() => fetchHabits({ silent: true }), { pollIntervalMs: 8000 });

  const addHabit = useCallback(async (habitData) => {
    const { data: newHabit, error: addError } = await createHabit(habitData);
    if (addError) {
      throw new Error(addError);
    }
    requestId.current++;
    setHabits((prevHabits) => {
      if (prevHabits.some((habit) => habit.id === newHabit.id)) return prevHabits;
      const next = [...prevHabits, newHabit];
      setCachedView(cacheKey, next);
      return next;
    });
    return newHabit;
  }, [cacheKey]);

  const removeHabit = useCallback(async (habitId) => {
    const { error: deleteError } = await deleteHabit(habitId);
    if (deleteError) {
      console.error('Failed to delete habit:', deleteError);
      throw new Error(deleteError);
    }
    requestId.current++;
    setHabits((prevHabits) => {
      const next = prevHabits.filter((h) => h.id !== habitId);
      setCachedView(cacheKey, next);
      return next;
    });
  }, [cacheKey]);

  const updateHabit = useCallback(async (habitId, habitData) => {
    const { data: updatedHabit, error: updateError } = await apiUpdateHabit(habitId, habitData);
    if (updateError) {
      throw new Error(updateError);
    }
    requestId.current++;
    setHabits((prevHabits) => {
      const next = prevHabits.map((h) => (h.id === habitId ? updatedHabit : h));
      setCachedView(cacheKey, next);
      return next;
    });
    return updatedHabit;
  }, [cacheKey]);

  return { habits, isLoading, error, addHabit, removeHabit, updateHabit, refetch: fetchHabits };
};
