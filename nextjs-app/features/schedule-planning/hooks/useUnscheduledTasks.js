'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { getCurrentUserId } from '@/services/userSession';
import { getCachedView, setCachedView } from '@/utils/viewCache';
import { fetchUnscheduledTasks as fetchUnscheduledTasksRequest } from '../services/scheduleService';

/**
 * @description 从所有“进行中”的项目中获取未安排的任务
 * @returns {{tasks: Array, loading: boolean, error: Error|null, refetch: Function}}
 */
export default function useUnscheduledTasks() {
  const cacheKey = `unscheduled-tasks:u${getCurrentUserId()}`;
  const cachedInitial = getCachedView(cacheKey);
  const [tasks, setTasks] = useState(() => cachedInitial || []);
  const [loading, setLoading] = useState(() => !cachedInitial);
  const [error, setError] = useState(null);
  const hasTasksRef = useRef(Array.isArray(tasks) && tasks.length > 0);
  hasTasksRef.current = Array.isArray(tasks) && tasks.length > 0;

  const sortTasks = useCallback(
    (taskList = []) =>
      [...taskList].sort((leftTask, rightTask) => {
        const leftOrder = leftTask?.order ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = rightTask?.order ?? Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return String(leftTask?.title || '').localeCompare(String(rightTask?.title || ''), 'zh-Hans-CN');
      }),
    []
  );

  const fetchUnscheduledTasks = useCallback(async () => {
    const showSpinner = !hasTasksRef.current;
    if (showSpinner) {
      setLoading(true);
    }
    setError(null);
    try {
      const { data, error: requestError } = await fetchUnscheduledTasksRequest();

      if (requestError) {
        throw new Error(requestError);
      }

      const normalizedTasks = Array.isArray(data)
        ? data
        : Array.isArray(data?.tasks)
        ? data.tasks
        : [];
      const sorted = sortTasks(normalizedTasks);
      setCachedView(cacheKey, sorted);
      setTasks(sorted);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch tasks');
    } finally {
      if (showSpinner) {
        setLoading(false);
      }
    }
  }, [cacheKey, sortTasks]);

  const removeTaskById = useCallback((taskId) => {
    setTasks((currentTasks) => currentTasks.filter((task) => task.id !== taskId));
  }, []);

  useEffect(() => {
    fetchUnscheduledTasks();
  }, [fetchUnscheduledTasks]);

  return { tasks, loading, error, refetch: fetchUnscheduledTasks, removeTaskById };
}
