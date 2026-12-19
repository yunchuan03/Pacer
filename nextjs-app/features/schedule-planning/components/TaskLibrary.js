'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FaChevronDown, FaChevronRight } from 'react-icons/fa';

import { PanelSection } from '@/components/layout/PanelSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import InlineNotice from '@/components/ui/InlineNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { StatusBadge } from '@/components/ui/StatusBadge';

import {
  PERIODS,
  TASK_ADD_EVENT,
  TASK_DRAG_DATA_TYPE,
  TASK_LIBRARY_REFRESH_EVENT,
} from '../constants';
import { decomposeScheduleTask } from '../services/scheduleService';
import useUnscheduledTasks from '../hooks/useUnscheduledTasks';

const normalizeStatus = (status) => {
  if (['pending', 'To Do', 'todo'].includes(status)) return 'pending';
  if (['in_progress', 'In Progress'].includes(status)) return 'in_progress';
  if (['completed', 'Done'].includes(status)) return 'completed';
  return status;
};

const writeTaskDragPayload = (dragEvent, taskPayload) => {
  dragEvent.stopPropagation();
  if (!dragEvent.dataTransfer) {
    return;
  }
  const serialized = JSON.stringify(taskPayload);
  dragEvent.dataTransfer.effectAllowed = 'copy';
  dragEvent.dataTransfer.setData(TASK_DRAG_DATA_TYPE, serialized);
  dragEvent.dataTransfer.setData('text/plain', serialized);
};

const stopDragPropagation = (dragEvent) => {
  dragEvent.stopPropagation();
};

const TaskItem = ({
  task,
  expanded,
  feedback,
  isDecomposing,
  onToggleExpand,
  onDecompose,
  onQuickAdd,
}) => {
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  const hasSubtasks = subtasks.length > 0;
  const isBlocked = Boolean(task.blocking_tasks?.length);
  const canDragTask = !isBlocked && !hasSubtasks;

  const renderQuickAdds = (targetTask) => (
    <div className="flex flex-wrap gap-1">
      {[null, ...PERIODS].map((period) => (
        <button
          key={period || 'auto'}
          type="button"
          draggable={false}
          onDragStart={stopDragPropagation}
          onClick={(clickEvent) => {
            clickEvent.stopPropagation();
            onQuickAdd(targetTask, period);
          }}
          className="min-h-8 rounded-md border border-rule bg-paper px-2 text-xs text-ink-body transition-colors hover:border-ink hover:text-ink"
        >
          {period || '自动'}
        </button>
      ))}
    </div>
  );

  return (
    <li
      draggable={canDragTask}
      onDragStart={canDragTask ? (dragEvent) => writeTaskDragPayload(dragEvent, task) : undefined}
      className={`border-b border-rule py-3.5 transition-colors last:border-b-0 ${
        canDragTask ? 'cursor-grab hover:bg-paper-muted/50 active:cursor-grabbing' : ''
      }`}
    >
      <div className="space-y-3">
        <div className={hasSubtasks ? 'flex items-start justify-between gap-3' : 'space-y-2'}>
          <div className="w-full min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="min-w-0 break-words text-sm font-semibold leading-snug text-ink">
                {task.title}
              </h4>
              {task.order ? (
                <span className="shrink-0 font-sans text-[11px] tabular-nums text-ink-muted">
                  #{task.order}
                </span>
              ) : null}
              {task.is_overdue_scheduled ? (
                <StatusBadge tone="ochre">逾期回流</StatusBadge>
              ) : null}
            </div>
            {task.project_name || task.phase_title ? (
              <p className="mt-0.5 text-[11px] text-ink-muted">
                {task.project_name || ''}
                {task.project_name && task.phase_title ? ' · ' : ''}
                {task.phase_title || ''}
              </p>
            ) : null}
            {task.description ? (
              <p className="mt-1 break-words text-xs leading-5 text-ink-body">{task.description}</p>
            ) : null}
            {isBlocked ? <p className="mt-1 text-xs text-ink-body">等待 {task.blocking_tasks.join('、')}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-xs tabular-nums text-ink-muted">
              <span>{task.remaining_minutes ? `还需 ${task.remaining_minutes} 分钟` : `预计 ${task.estimated_hours || 1} 小时`}</span>
              {hasSubtasks ? <span>已拆分 {subtasks.length} 个子任务</span> : null}
              {feedback?.message ? <span className={feedback.className}>{feedback.message}</span> : null}
            </div>
          </div>
          <div className="flex shrink-0 items-start">
            {hasSubtasks ? (
              <button
                type="button"
                draggable={false}
                onDragStart={stopDragPropagation}
                onClick={(clickEvent) => {
                  clickEvent.stopPropagation();
                  onToggleExpand(task.id, !expanded);
                }}
                aria-expanded={expanded}
                aria-label={expanded ? `收起 ${task.title} 的子任务` : `展开 ${task.title} 的子任务`}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-muted transition-colors hover:bg-paper-muted hover:text-ink"
              >
                <span>{expanded ? '收起' : '展开'}</span>
                {expanded ? <FaChevronDown className="text-[10px]" /> : <FaChevronRight className="text-[10px]" />}
              </button>
            ) : !isBlocked ? (
              <div className="flex flex-wrap items-center gap-1">
                {renderQuickAdds(task)}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  draggable={false}
                  onDragStart={stopDragPropagation}
                  onClick={(clickEvent) => {
                    clickEvent.stopPropagation();
                    onDecompose(task);
                  }}
                  disabled={isDecomposing}
                  className="h-auto px-1.5 py-0.5 text-xs text-ink-muted hover:text-ink"
                >
                  {isDecomposing ? '拆分中...' : '拆分任务'}
                </Button>
              </div>
            ) : null}
          </div>
        </div>

        {hasSubtasks && expanded ? (
          <ol className="list-none space-y-2 border-l border-rule pl-3">
            {subtasks.map((subtask) => {
              const subtaskStatus = normalizeStatus(subtask.status);
              const draggableSubtask = { ...subtask, kind: 'subtask' };
              return (
                <li
                  key={subtask.id}
                  draggable={!isBlocked}
                  onDragStart={isBlocked ? undefined : (dragEvent) => writeTaskDragPayload(dragEvent, draggableSubtask)}
                  className={isBlocked ? 'space-y-1 px-1.5 py-1' : 'cursor-grab space-y-1 rounded-md px-1.5 py-1 hover:bg-paper-muted/60 active:cursor-grabbing'}
                >
                  <div className="space-y-1">
                    <div className="min-w-0">
                      <p
                        className={`text-xs leading-5 ${
                          subtaskStatus === 'completed'
                            ? 'text-ink-muted line-through decoration-rule'
                            : 'text-ink'
                        }`}
                      >
                        {subtask.title}
                      </p>
                      {subtask.description ? (
                        <p className="text-[11px] leading-5 text-ink-body">{subtask.description}</p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-xs text-ink-body">
                      {subtask.remaining_minutes ? <span>还需 {subtask.remaining_minutes} 分钟</span> : subtask.estimated_hours ? (
                        <span className="font-mono tabular-nums">{subtask.estimated_hours}h</span>
                      ) : null}
                      {isBlocked ? null : renderQuickAdds(draggableSubtask)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>
    </li>
  );
};

const TaskLibrary = ({ onReturn }) => {
  const { tasks, loading, error, refetch, removeTaskById } = useUnscheduledTasks();
  const [expandedTaskIds, setExpandedTaskIds] = useState({});
  const [decomposingTaskIds, setDecomposingTaskIds] = useState({});
  const [feedbackByTaskId, setFeedbackByTaskId] = useState({});
  const [query, setQuery] = useState('');

  const normalizedTasks = useMemo(
    () =>
      tasks.map((task) => ({
        ...task,
        subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
      })),
    [tasks]
  );

  const handleQuickAdd = useCallback((task, period) => {
    window.dispatchEvent(
      new CustomEvent(TASK_ADD_EVENT, {
        detail: { task, period },
      })
    );
  }, []);

  const search = query.trim().toLowerCase();
  const matches = (value) => value?.toLowerCase().includes(search);
  const visibleTasks = search ? normalizedTasks.filter((task) =>
    [task.title, task.project_name, task.phase_title].some(matches)
    || task.subtasks.some((subtask) => matches(subtask.title))
  ) : normalizedTasks;

  const handleDecompose = useCallback(
    async (task) => {
      if (!task?.id) {
        return null;
      }

      setDecomposingTaskIds((currentState) => ({
        ...currentState,
        [task.id]: true,
      }));
      setFeedbackByTaskId((currentState) => {
        const nextState = { ...currentState };
        delete nextState[task.id];
        return nextState;
      });

      try {
        const result = await decomposeScheduleTask(task.id);
        const subtaskCount = Array.isArray(result?.task?.subtasks) ? result.task.subtasks.length : 0;

        setExpandedTaskIds((currentState) => ({
          ...currentState,
          [task.id]: true,
        }));
        setFeedbackByTaskId((currentState) => ({
          ...currentState,
          [task.id]: {
            message: subtaskCount > 0 ? `已生成 ${subtaskCount} 个子任务` : '未生成可持久化子任务',
            className: subtaskCount > 0 ? 'text-moss' : 'text-ochre',
          },
        }));

        await refetch();
        return result;
      } catch (decomposeError) {
        setFeedbackByTaskId((currentState) => ({
          ...currentState,
          [task.id]: {
            message: decomposeError?.message || '拆分任务失败',
            className: 'text-seal',
          },
        }));
        return null;
      } finally {
        setDecomposingTaskIds((currentState) => ({
          ...currentState,
          [task.id]: false,
        }));
      }
    },
    [refetch]
  );

  useEffect(() => {
    const handleRefresh = (event) => {
      const taskId = event?.detail?.taskId;
      if (taskId) {
        removeTaskById(taskId);
      }
      refetch();
    };

    window.addEventListener(TASK_LIBRARY_REFRESH_EVENT, handleRefresh);
    return () => {
      window.removeEventListener(TASK_LIBRARY_REFRESH_EVENT, handleRefresh);
    };
  }, [refetch, removeTaskById]);

  const renderContent = () => {
    if (loading) {
      return <LoadingSpinner size="sm" label="加载任务中..." className="py-8" />;
    }
    if (error) {
      return <InlineNotice tone="error" action={<Button type="button" variant="ghost" className="min-h-11" onClick={refetch}>重试</Button>}>
        加载任务失败。
      </InlineNotice>;
    }
    if (normalizedTasks.length === 0) {
      return (
        <div className="space-y-1.5 py-6 text-center">
          <p className="text-sm text-ink-body">进行中的项目没有待排任务。</p>
          {onReturn ? <Button type="button" variant="ghost" className="min-h-11" onClick={onReturn}>返回日程</Button> : null}
        </div>
      );
    }

    if (!visibleTasks.length) return <div className="flex items-center justify-between gap-2 text-sm text-ink-body">
      没找到匹配的任务。<Button type="button" variant="ghost" className="min-h-11" onClick={() => setQuery('')}>清空搜索</Button>
    </div>;
    return (
      <ol className="list-none p-0">
        {visibleTasks.map((task) => (
          <TaskItem
            key={task.id}
            task={task}
            expanded={expandedTaskIds[task.id] ?? Boolean(search && task.subtasks.some((subtask) => matches(subtask.title)))}
            feedback={feedbackByTaskId[task.id]}
            isDecomposing={Boolean(decomposingTaskIds[task.id])}
            onToggleExpand={(taskId, nextExpanded) =>
              setExpandedTaskIds((currentState) => ({
                ...currentState,
                [taskId]: nextExpanded,
              }))
            }
            onDecompose={handleDecompose}
            onQuickAdd={handleQuickAdd}
          />
        ))}
      </ol>
    );
  };

  return (
    <PanelSection title="任务库">
      <Input variant="boxed" type="search" aria-label="搜索任务或项目" placeholder="搜索任务或项目"
        value={query} onChange={(event) => { setQuery(event.target.value); setExpandedTaskIds({}); }} className="mb-3" />
      <div className="flex items-center justify-between border-b border-rule pb-2.5 text-xs text-ink-muted">
        <span className="font-sans tabular-nums">{visibleTasks.length} 个未安排任务</span>
        <span>点选或拖拽加入</span>
      </div>
      <div>{renderContent()}</div>
    </PanelSection>
  );
};

export default TaskLibrary;
