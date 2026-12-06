import { useState, useEffect, useCallback, useRef } from 'react';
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
  hasHabitsRef.current = Array.isArray(habits) && habits.length > 0;

  const fetchHabits = useCallback(async () => {
    const showSpinner = !hasHabitsRef.current;
    try {
      if (showSpinner) {
        setIsLoading(true);
      }
      setError(null);
      const { data: habitsData, error: fetchError } = await getHabits();
      if (fetchError) {
        throw new Error(fetchError);
      }
      const nextHabits = habitsData || [];
      setCachedView(cacheKey, nextHabits);
      setHabits(nextHabits);
    } catch (err) {
      setError(err.message);
      console.error('Failed to fetch habits:', err);
    } finally {
      if (showSpinner) {
        setIsLoading(false);
      }
    }
  }, [cacheKey]);

  useEffect(() => {
    fetchHabits();
  }, [fetchHabits]);

  const addHabit = useCallback(async (habitData) => {
    const { data: newHabit, error: addError } = await createHabit(habitData);
    if (addError) {
      throw new Error(addError);
    }
    setHabits((prevHabits) => {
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
    setHabits((prevHabits) => {
      const next = prevHabits.map((h) => (h.id === habitId ? updatedHabit : h));
      setCachedView(cacheKey, next);
      return next;
    });
    return updatedHabit;
  }, [cacheKey]);

  return { habits, isLoading, error, addHabit, removeHabit, updateHabit, refetch: fetchHabits };
};
