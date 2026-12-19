'use client';

import { TaskLaunchActions, TaskLaunchControl } from '@/components/tasks/TaskLaunchLink';

import React, { useMemo, useState } from 'react';
import { FaChevronDown, FaChevronRight, FaRegTrashAlt } from 'react-icons/fa';
import { FiCheckCircle, FiCpu, FiLayers, FiPlus } from 'react-icons/fi';
import { getStatusStyle, getStatusText } from '@/utils/styles';
import { unwrapApiResult } from '@/services/http';
import { updateScheduleSubtaskStatus } from '@/services/scheduleApi';
import TaskScheduleControl from '@/features/schedule-planning/components/TaskScheduleControl';
import { useModal } from '@/context/ModalContext';
import EditableField from '@/components/ui/EditableField';
import AIAssistTrigger from '@/components/ai/AIAssistTrigger';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import PhaseActionDialog from './PhaseActionDialog';
import { getRollingWaveSummary } from '../utils/rollingWaveUtils';

const VIEW_MODES = [
  { key: 'list', label: '列表' },
  { key: 'kanban', label: '看板' },
  { key: 'calendar', label: '阶段' },
];

const normalizeStatus = (status) => {
  if (['pending', 'To Do', 'todo'].includes(status)) return 'pending';
  if (['in_progress', 'In Progress'].includes(status)) return 'in_progress';
  if (['completed', 'Done', 'done'].includes(status)) return 'completed';
  return status;
};

const normalizeSubtasks = (subtasks = []) =>
  Array.isArray(subtasks)
    ? subtasks.map((subtask) => ({
        ...subtask,
        status: normalizeStatus(subtask.status),
      }))
    : [];

const getSubtaskSummary = (subtasks = []) => {
  const total = subtasks.length;
  const completed = subtasks.filter((subtask) => subtask.status === 'completed').length;
  return { total, completed };
};

const getTaskWithNormalizedSubtasks = (task) => {
  const normalizedSubtasks = normalizeSubtasks(task.subtasks);
  return {
    ...task,
    status: normalizeStatus(task.status),
    subtasks: normalizedSubtasks,
    subtaskSummary: getSubtaskSummary(normalizedSubtasks),
  };
};

export default function TaskList({
  tasks = [],
  phases = [],
  projectId,
  projectName = '',
  projectStatus = 'in_progress',
  onTaskUpdate = async () => {},
  onTaskDelete = async () => {},
  onTaskStatusChange = async () => {},
  onSubtaskStatusChange = null,
  onTaskDecompose = async () => null,
  onExpandPhase = null,
  onCreatePhase = null,
  onGenerateNextPhase = null,
  onProjectStatusChange = null,
  loading = false,
  error = null,
  refreshTasks = () => {},
}) {
  const { openModal, closeModal } = useModal();
  const [viewMode, setViewMode] = useState('list');
  const [expandedTaskIds, setExpandedTaskIds] = useState({});
  const [collapsedPhaseKeys, setCollapsedPhaseKeys] = useState({});
  const [expandingPhaseIds, setExpandingPhaseIds] = useState({});
  const [decomposingTaskIds, setDecomposingTaskIds] = useState({});
  const [updatingSubtaskIds, setUpdatingSubtaskIds] = useState({});
  const [decompositionFeedbackByTaskId, setDecompositionFeedbackByTaskId] = useState({});
  const [phaseDialogState, setPhaseDialogState] = useState({
    open: false,
    mode: 'add',
    targetPhase: null,
    initialTab: 'ai',
  });
  const [feedback, setFeedback] = useState(null);

  const normalizedTasks = useMemo(
    () => tasks.map((task) => getTaskWithNormalizedSubtasks(task)),
    [tasks]
  );

  const rollingWave = useMemo(
    () => getRollingWaveSummary(phases, normalizedTasks),
    [phases, normalizedTasks]
  );

  const sortedPhases = useMemo(
    () => rollingWave.phaseEntries.map((entry) => entry.phase),
    [rollingWave]
  );

  const canAddPhase =
    typeof onCreatePhase === 'function' || typeof onGenerateNextPhase === 'function';

  const toggleTaskExpansion = (taskId) => {
    setExpandedTaskIds((currentState) => ({
      ...currentState,
      [taskId]: !currentState[taskId],
    }));
  };

  const togglePhaseCollapse = (phaseKey) => {
    setCollapsedPhaseKeys((currentState) => ({
      ...currentState,
      [phaseKey]: !currentState[phaseKey],
    }));
  };

  if (loading) {
    return (
      <div className="rounded-sm border border-dashed border-rule bg-paper-muted p-8 text-center">
        <LoadingSpinner label="加载任务中..." />
      </div>
    );
  }

  if (error) {
    return (
      <InlineNotice
        tone="error"
        action={
          <Button type="button" variant="danger" size="sm" onClick={refreshTasks}>
            重试
          </Button>
        }
      >
        {error}
      </InlineNotice>
    );
  }

  if (normalizedTasks.length === 0 && sortedPhases.length === 0) {
    return (
      <div className="rounded-sm border border-dashed border-rule bg-paper-muted p-8 text-center">
        <p className="text-sm text-ink-body">暂无任务数据</p>
        {!projectId ? <p className="mt-2 text-xs text-ink-muted">请先生成学习计划</p> : null}
      </div>
    );
  }

  const handlePhaseExpand = async (phase, payload = undefined) => {
    if (!phase?.id || typeof onExpandPhase !== 'function') {
      return;
    }
    setFeedback(null);
    setExpandingPhaseIds((currentState) => ({
      ...currentState,
      [phase.id]: true,
    }));
    try {
      if (payload !== undefined) {
        await onExpandPhase(phase.id, payload);
      } else {
        await onExpandPhase(phase.id);
      }
      setCollapsedPhaseKeys((currentState) => ({
        ...currentState,
        [`phase-${phase.id}`]: false,
      }));
      setFeedback({ tone: 'success', message: `已展开「${phase.title}」的具体任务。` });
    } catch (err) {
      console.error('Failed to expand phase:', err);
      setFeedback({ tone: 'error', message: `展开阶段失败：${err?.message || '请稍后重试'}` });
      throw err;
    } finally {
      setExpandingPhaseIds((currentState) => ({
        ...currentState,
        [phase.id]: false,
      }));
    }
  };

  const handleGenerateNextPhase = async (payload) => {
    if (typeof onGenerateNextPhase !== 'function') return;
    setFeedback(null);
    const result = await onGenerateNextPhase(payload);
    const createdCount = Array.isArray(result?.created_tasks) ? result.created_tasks.length : 0;
    const phaseTitle = result?.phase?.title || '下一阶段';
    setFeedback({
      tone: 'success',
      message:
        createdCount > 0
          ? `已规划并追加「${phaseTitle}」，生成 ${createdCount} 个可执行任务。`
          : `已追加阶段「${phaseTitle}」。`,
    });
  };

  const handleCreateManualPhase = async (payload) => {
    if (typeof onCreatePhase !== 'function') return;
    setFeedback(null);
    const result = await onCreatePhase(payload);
    const phaseTitle = result?.phase?.title || payload?.title || '新阶段';
    setFeedback({ tone: 'success', message: `已新建阶段「${phaseTitle}」。` });
  };

  const handleTaskStatusChange = async (taskId, newStatus) => {
    setFeedback(null);
    try {
      await onTaskStatusChange(taskId, newStatus);
    } catch (err) {
      console.error('Failed to update task status:', err);
      setFeedback({ tone: 'error', message: `更新任务状态失败：${err?.message || '请稍后重试'}` });
    }
  };

  const handleSubtaskToggle = async (taskId, subtask) => {
    const nextStatus = subtask.status === 'completed' ? 'pending' : 'completed';
    setFeedback(null);
    setUpdatingSubtaskIds((currentState) => ({
      ...currentState,
      [subtask.id]: true,
    }));

    try {
      if (typeof onSubtaskStatusChange === 'function') {
        await onSubtaskStatusChange(taskId, subtask.id, nextStatus);
      } else {
        unwrapApiResult(
          await updateScheduleSubtaskStatus(subtask.id, nextStatus),
          '更新子任务状态失败'
        );
        await refreshTasks();
      }
    } catch (err) {
      console.error('Failed to update subtask status:', err);
      setFeedback({ tone: 'error', message: `更新子任务状态失败：${err?.message || '请稍后重试'}` });
    } finally {
      setUpdatingSubtaskIds((currentState) => ({
        ...currentState,
        [subtask.id]: false,
      }));
    }
  };

  const confirmDeleteTask = async (task) => {
    setFeedback(null);
    try {
      await onTaskDelete(task.id);
      closeModal();
    } catch (err) {
      console.error('Failed to delete task:', err);
      closeModal();
      setFeedback({ tone: 'error', message: `删除任务失败：${err?.message || '请稍后重试'}` });
    }
  };

  const handleTaskDelete = (task) => {
    openModal(
      <ConfirmDialog
        title="删除任务"
        description={`确定要删除任务“${task.title}”吗？此操作无法撤销。`}
        confirmLabel="确认删除"
        cancelLabel="取消"
        tone="danger"
        onCancel={closeModal}
        onConfirm={() => confirmDeleteTask(task)}
      />
    );
  };

  const handleTaskDecompose = async (task) => {
    if (!task?.id) {
      return;
    }

    setDecomposingTaskIds((currentState) => ({
      ...currentState,
      [task.id]: true,
    }));
    setDecompositionFeedbackByTaskId((currentState) => {
      const nextState = { ...currentState };
      delete nextState[task.id];
      return nextState;
    });

    try {
      const result = await onTaskDecompose(task.id);
      const updatedTask = result?.task ?? null;
      const subtaskCount = Array.isArray(updatedTask?.subtasks) ? updatedTask.subtasks.length : 0;

      if (subtaskCount > 0) {
        setExpandedTaskIds((currentState) => ({
          ...currentState,
          [task.id]: true,
        }));
        setDecompositionFeedbackByTaskId((currentState) => ({
          ...currentState,
          [task.id]: {
            tone: 'success',
            message: `已生成 ${subtaskCount} 个子任务`,
          },
        }));
      } else {
        setDecompositionFeedbackByTaskId((currentState) => ({
          ...currentState,
          [task.id]: {
            tone: result?.used_fallback_blocks ? 'muted' : 'warning',
            message: result?.used_fallback_blocks
              ? '本次未生成可持久化子任务，排程时会按临时工作块处理'
              : '暂未生成子任务，请稍后重试',
          },
        }));
      }
    } catch (err) {
      console.error('Failed to decompose task:', err);
      setDecompositionFeedbackByTaskId((currentState) => ({
        ...currentState,
        [task.id]: {
          tone: 'error',
          message: err?.message || '拆分任务失败',
        },
      }));
    } finally {
      setDecomposingTaskIds((currentState) => ({
        ...currentState,
        [task.id]: false,
      }));
    }
  };

  const getFeedbackClasses = (tone) => {
    switch (tone) {
      case 'success':
        return 'text-moss';
      case 'error':
        return 'text-seal';
      case 'warning':
        return 'text-ochre';
      default:
        return 'text-ink-muted';
    }
  };

  const renderSubtasks = (task) => {
    const subtasks = task.subtasks || [];
    const taskFeedback = decompositionFeedbackByTaskId[task.id];
    const isDecomposing = Boolean(decomposingTaskIds[task.id]);

    if (subtasks.length === 0) {
      return (
        <div className="border-t border-rule pt-3">
          <div className="flex items-center justify-between gap-3">
            <div className={`text-xs ${getFeedbackClasses(taskFeedback?.tone)}`}>
              {taskFeedback?.message || '尚未拆分子任务'}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => handleTaskDecompose(task)}
              disabled={isDecomposing}
            >
              {isDecomposing ? '拆分中...' : '拆分任务'}
            </Button>
          </div>
        </div>
      );
    }

    const isExpanded = Boolean(expandedTaskIds[task.id]);

    return (
      <div className="border-t border-rule pt-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <span>子任务</span>
            <span className="font-mono tabular-nums text-ink-body">
              {task.subtaskSummary.completed} / {task.subtaskSummary.total}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {taskFeedback?.message ? (
              <span className={`text-xs ${getFeedbackClasses(taskFeedback.tone)}`}>
                {taskFeedback.message}
              </span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => toggleTaskExpansion(task.id)}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? `收起 ${task.title} 的子任务` : `展开 ${task.title} 的子任务`}
            >
              <span>{isExpanded ? '收起' : '展开'}</span>
              {isExpanded ? (
                <FaChevronDown className="h-3 w-3" />
              ) : (
                <FaChevronRight className="h-3 w-3" />
              )}
            </Button>
          </div>
        </div>

        {isExpanded ? (
          <ol className="mt-3 list-none space-y-2 pl-0">
            {subtasks.map((subtask) => {
              const isCompleted = subtask.status === 'completed';
              const isUpdating = Boolean(updatingSubtaskIds[subtask.id]);

              return (
                <li key={subtask.id} className="border-l border-rule pl-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={isCompleted}
                        disabled={isUpdating}
                        onChange={() => handleSubtaskToggle(task.id, subtask)}
                        aria-label={`切换子任务 ${subtask.title} 完成状态`}
                        className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-ink disabled:cursor-wait"
                      />
                      <div className="min-w-0">
                        <p
                          className={`text-sm leading-6 ${
                            isCompleted
                              ? 'text-ink-muted line-through decoration-rule'
                              : 'text-ink-body'
                          }`}
                        >
                          {subtask.title}
                        </p>
                        {subtask.description ? (
                          <p className="mt-0.5 text-xs leading-5 text-ink-muted">
                            {subtask.description}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums text-ink-muted">
                      {subtask.order ? <span>#{subtask.order}</span> : null}
                      {subtask.remaining_minutes ? <span>还需 {subtask.remaining_minutes} 分钟</span> : subtask.estimated_hours ? <span>{subtask.estimated_hours}h</span> : null}
                      <StatusBadge className={getStatusStyle(subtask.status)}>
                        {getStatusText(subtask.status)}
                      </StatusBadge>
                    </div>
                  </div>
                  <TaskScheduleControl
                    task={{ ...subtask, kind: 'subtask', blocking_tasks: task.blocking_tasks }}
                    canSchedule={projectStatus === 'in_progress'}
                    onRefresh={refreshTasks}
                  />
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>
    );
  };

  const renderTaskCardList = (taskItems) => (
    <ol className="list-none space-y-3 p-0">
      {taskItems.map((task, index) => (
        <li key={task.id || index} className="w-full rounded-md border border-rule bg-paper px-4 py-4">
          <div className="flex flex-col gap-4 md:flex-row md:items-start">
            <span className="shrink-0 font-mono text-sm tabular-nums text-ink-muted">
              {task.order || index + 1}.
            </span>
            <div className="w-full min-w-0 flex-1 space-y-3">
              <EditableField
                initialValue={task.title}
                onSave={(newTitle) => onTaskUpdate(task.id, { title: newTitle })}
                inputClassName="w-full border-b border-ink bg-transparent text-base font-semibold text-ink focus:outline-none"
                className="text-base font-semibold leading-snug text-ink"
                renderValue={(value) => value}
              />
              <EditableField
                as="p"
                initialValue={task.description}
                onSave={(newDescription) => onTaskUpdate(task.id, { description: newDescription })}
                inputClassName="w-full border-b border-ink bg-transparent text-sm text-ink-body focus:outline-none"
                className="text-sm leading-6 text-ink-body"
                renderValue={(value) => value || '暂无描述'}
              />
              <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                <span className="inline-flex items-center gap-1">
                  预计工时：
                  <EditableField
                    initialValue={String(task.estimated_hours || '0')}
                    onSave={(newHours) =>
                      onTaskUpdate(task.id, { estimated_hours: parseFloat(newHours) || 0 })
                    }
                    className="inline-flex w-auto font-sans tabular-nums text-ink-body"
                    renderValue={(value) => `${value} 小时`}
                  />
                </span>
                <TaskScheduleControl
                  task={task}
                  canSchedule={projectStatus === 'in_progress'}
                  onRefresh={refreshTasks}
                />
                <AIAssistTrigger
                  scene="task_design"
                  draftKey={task.id ?? `task-${index}`}
                  size="xs"
                  buttonLabel="AI 帮我想怎么做"
                  dialogTitle="AI 帮我细化任务做法"
                  dialogDescription="把模糊任务转化为清晰可执行的步骤与验收标准，采纳后将自动更新任务标题与描述。"
                  fieldLabel="任务标题"
                  currentValue={task.title || ''}
                  secondaryValue={task.description || ''}
                  secondaryLabel="任务描述"
                  context={{
                    所属项目: projectName || '',
                    预计工时: task.estimated_hours ? `${task.estimated_hours}小时` : '未估时',
                  }}
                  onApply={async (suggestion) => {
                    const updates = { title: suggestion.value };
                    if (suggestion.secondary_value) {
                      updates.description = suggestion.secondary_value;
                    }
                    await onTaskUpdate(task.id, updates);
                  }}
                />
              </div>
              <TaskLaunchControl task={task} onSaved={refreshTasks} />
              {renderSubtasks(task)}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2 md:ml-4 md:w-[136px]">
              <select
                value={task.status}
                onChange={(e) => handleTaskStatusChange(task.id, e.target.value)}
                aria-label={`更新任务 ${task.title} 状态`}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium outline-none focus:ring-1 focus:ring-ink ${getStatusStyle(
                  task.status
                )}`}
              >
                <option value="pending">待开始</option>
                <option value="in_progress">进行中</option>
                <option value="completed">已完成</option>
              </select>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => handleTaskDelete(task)}
                aria-label={`删除任务 ${task.title}`}
                className="text-ink-muted hover:text-seal"
              >
                <FaRegTrashAlt className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );

  const renderListView = () => {
    if (sortedPhases.length === 0) {
      return renderTaskCardList(normalizedTasks);
    }

    const phaseIdSet = new Set(sortedPhases.map((phase) => phase.id));
    const orphanTasks = normalizedTasks.filter(
      (task) => !task.phase_id || !phaseIdSet.has(task.phase_id)
    );

    return (
      <div className="space-y-6">
        {sortedPhases.map((phase, phaseIndex) => {
          const phaseTasks = normalizedTasks.filter((task) => task.phase_id === phase.id);
          const phaseKey = `phase-${phase.id || phase.order || phaseIndex}`;
          const isCollapsed = Boolean(collapsedPhaseKeys[phaseKey]);
          const isExpanding = Boolean(expandingPhaseIds[phase.id]);
          const completedInPhase = phaseTasks.filter((t) => t.status === 'completed').length;
          const phaseTone =
            phase.status === 'completed' || (phaseTasks.length > 0 && completedInPhase === phaseTasks.length)
              ? 'moss'
              : phase.is_expanded || phaseTasks.length > 0
              ? 'slate-ink'
              : 'neutral';
          const phaseStatusLabel =
            phaseTone === 'moss' ? '已完成' : phaseTone === 'slate-ink' ? '推进中' : '待展开';

          return (
            <section key={phaseKey} className="space-y-3 border-b border-rule pb-5 last:border-b-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => togglePhaseCollapse(phaseKey)}
                  aria-expanded={!isCollapsed}
                  className="flex min-w-0 flex-1 items-start gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink"
                >
                  <span className="mt-1 shrink-0 text-ink-muted">
                    {isCollapsed ? (
                      <FaChevronRight className="h-3 w-3" />
                    ) : (
                      <FaChevronDown className="h-3 w-3" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-sans text-xs tabular-nums text-ink-muted">
                        阶段 {phase.order || phaseIndex + 1}
                      </span>
                      <h3 className="break-words font-display text-base font-semibold tracking-tight text-ink">
                        {phase.title}
                      </h3>
                      <StatusBadge tone={phaseTone} dot>
                        {phaseStatusLabel}
                      </StatusBadge>
                    </div>
                    {phase.deliverable ? (
                      <p className="break-words text-xs leading-5 text-ink-body">
                        交付物：{phase.deliverable}
                      </p>
                    ) : null}
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-3 font-sans text-xs tabular-nums text-ink-muted">
                  {phaseTasks.length > 0 ? (
                    <span>
                      {completedInPhase}/{phaseTasks.length} 项
                    </span>
                  ) : null}
                  <span>约 {phase.estimated_hours || 0} 小时</span>
                </div>
              </div>

              {!isCollapsed ? (
                phaseTasks.length > 0 ? (
                  renderTaskCardList(phaseTasks)
                ) : (
                  <div className="flex flex-col gap-3 rounded-md border border-dashed border-rule bg-paper-muted/60 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium text-ink">该阶段尚未拆出具体可执行任务</p>
                      <p className="text-xs leading-5 text-ink-body">
                        {phase.description || '完成当前阶段后，可按需生成本阶段的 1.5–4 小时任务清单。'}
                      </p>
                    </div>
                    {typeof onExpandPhase === 'function' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isExpanding}
                        onClick={() => void handlePhaseExpand(phase).catch(() => {})}
                        className="shrink-0"
                      >
                        {isExpanding ? '生成中...' : '展开本阶段任务'}
                      </Button>
                    ) : null}
                  </div>
                )
              ) : null}
            </section>
          );
        })}

        {orphanTasks.length > 0 ? (
          <section className="space-y-3">
            <h3 className="font-display text-base font-semibold tracking-tight text-ink">其他任务</h3>
            {renderTaskCardList(orphanTasks)}
          </section>
        ) : null}
      </div>
    );
  };

  const renderKanbanView = () => {
    const taskGroups = {
      pending: normalizedTasks.filter((task) => task.status === 'pending'),
      in_progress: normalizedTasks.filter((task) => task.status === 'in_progress'),
      completed: normalizedTasks.filter((task) => task.status === 'completed'),
    };

    const KanbanColumn = ({ title, columnTasks }) => (
      <div className="space-y-3">
        <div className="flex items-center justify-between border-b border-rule pb-2">
          <h3 className="text-xs tracking-[0.04em] text-ink-muted">{title}</h3>
          <span className="font-mono text-xs tabular-nums text-ink-muted">{columnTasks.length}</span>
        </div>
        <div className="space-y-2.5">
          {columnTasks.map((task, index) => (
            <div key={task.id || index} className="rounded-md border border-rule bg-paper p-3">
              <p className="break-words text-sm font-semibold leading-snug text-ink">{task.title}</p>
              <TaskLaunchActions link={task.launch_link} />
              {task.description ? (
                <p className="mt-1.5 break-words text-xs leading-5 text-ink-body">{task.description}</p>
              ) : null}
              <p className="mt-2 font-sans text-xs tabular-nums text-ink-muted">
                {task.remaining_minutes ? `还需 ${task.remaining_minutes} 分钟` : task.estimated_hours ? `${task.estimated_hours} 小时` : '未估时'}
              </p>
            </div>
          ))}
          {columnTasks.length === 0 ? (
            <p className="rounded-md border border-dashed border-rule bg-paper-muted p-3 text-center text-xs text-ink-muted">
              无任务
            </p>
          ) : null}
        </div>
      </div>
    );

    return (
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <KanbanColumn title="待开始" columnTasks={taskGroups.pending} />
        <KanbanColumn title="进行中" columnTasks={taskGroups.in_progress} />
        <KanbanColumn title="已完成" columnTasks={taskGroups.completed} />
      </div>
    );
  };

  const renderCalendarView = () => {
    if (sortedPhases.length > 0) {
      return (
        <div className="space-y-6">
          {sortedPhases.map((phase, idx) => {
            const phaseTasks = normalizedTasks.filter((task) => task.phase_id === phase.id);
            return (
              <section key={phase.id || idx} className="space-y-2 border-b border-rule pb-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold tracking-tight text-ink">
                    阶段 {phase.order || idx + 1} · {phase.title}
                  </h3>
                  <span className="font-sans text-xs tabular-nums text-ink-muted">
                    约 {phase.estimated_hours || 0} 小时
                  </span>
                </div>
                {phaseTasks.length > 0 ? (
                  <ol className="list-none space-y-2 p-0">
                    {phaseTasks.map((task, index) => (
                      <li
                        key={task.id || index}
                        className="flex items-center justify-between gap-3 border-t border-rule pt-2.5"
                      >
                        <p className="min-w-0 flex-1 break-words text-sm font-medium text-ink-body">
                          {task.title}
                        </p>
                        <TaskLaunchActions link={task.launch_link} />
                        <StatusBadge className={getStatusStyle(task.status)}>
                          {getStatusText(task.status)}
                        </StatusBadge>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-ink-muted">该阶段暂未展开具体任务。</p>
                )}
              </section>
            );
          })}
        </div>
      );
    }

    const tasksByPhase = normalizedTasks.reduce((accumulator, task) => {
      const phaseKey = task.phase || `阶段 ${task.order || 1}`;
      if (!accumulator[phaseKey]) {
        accumulator[phaseKey] = [];
      }
      accumulator[phaseKey].push(task);
      return accumulator;
    }, {});

    const sortedPhases = Object.keys(tasksByPhase).sort((a, b) => {
      const aNum = parseInt(a.match(/\d+/)?.[0] || '0', 10);
      const bNum = parseInt(b.match(/\d+/)?.[0] || '0', 10);
      return aNum - bNum;
    });

    return (
      <div className="space-y-6">
        {sortedPhases.map((phaseKey) => (
          <section key={phaseKey} className="space-y-2 border-b border-rule pb-4">
            <h3 className="font-display text-base font-semibold tracking-tight text-ink">
              {phaseKey}
            </h3>
            <ol className="list-none space-y-2 p-0">
              {tasksByPhase[phaseKey].map((task, index) => (
                <li
                  key={task.id || index}
                  className="flex items-center justify-between gap-3 border-t border-rule pt-2.5"
                >
                  <p className="text-sm font-medium text-ink-body">{task.title}</p>
                  <StatusBadge className={getStatusStyle(task.status)}>
                    {getStatusText(task.status)}
                  </StatusBadge>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6 font-sans">
      {feedback ? (
        <InlineNotice tone={feedback.tone} onDismiss={() => setFeedback(null)}>
          {feedback.message}
        </InlineNotice>
      ) : null}

      <div className="flex flex-col gap-3 border-b border-rule pb-4 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-display text-lg font-semibold tracking-tight text-ink">任务执行</h2>
        <div className="flex flex-wrap items-center gap-2">
          {canAddPhase ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                setPhaseDialogState({
                  open: true,
                  mode: 'add',
                  targetPhase: null,
                  initialTab: typeof onGenerateNextPhase === 'function' ? 'ai' : 'manual',
                })
              }
              className="gap-1 rounded-lg"
            >
              <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>新增阶段</span>
            </Button>
          ) : null}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="任务视图切换">
            {VIEW_MODES.map((item) => (
              <Button
                key={item.key}
                type="button"
                variant={viewMode === item.key ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setViewMode(item.key)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </div>
      </div>

      {rollingWave.readyForNextWave &&
      (rollingWave.nextUnexpandedPhase || canAddPhase) ? (
        <section className="rounded-lg border border-moss/35 bg-moss-soft/35 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-medium text-moss">
                <FiCheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {rollingWave.lastCompletedPhase
                    ? `阶段 ${rollingWave.lastCompletedPhase.order}（${rollingWave.lastCompletedPhase.title}）已全部完成`
                    : '当前已展开任务已全部完成'}
                </span>
              </div>
              <p className="text-xs leading-5 text-ink-body">
                {rollingWave.nextUnexpandedPhase
                  ? `可以立即展开下一阶段「阶段 ${rollingWave.nextUnexpandedPhase.order} · ${rollingWave.nextUnexpandedPhase.title}」，继续滚动波推进。`
                  : `可以由 AI 结合前期进展规划阶段 ${rollingWave.nextPhaseOrder}，或手动新增下一阶段。`}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {rollingWave.nextUnexpandedPhase && typeof onExpandPhase === 'function' ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={Boolean(expandingPhaseIds[rollingWave.nextUnexpandedPhase.id])}
                    onClick={() =>
                      setPhaseDialogState({
                        open: true,
                        mode: 'expand',
                        targetPhase: rollingWave.nextUnexpandedPhase,
                        initialTab: 'ai',
                      })
                    }
                    className="rounded-lg border border-rule bg-paper"
                  >
                    补充复盘后展开
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={Boolean(expandingPhaseIds[rollingWave.nextUnexpandedPhase.id])}
                    onClick={() =>
                      void handlePhaseExpand(rollingWave.nextUnexpandedPhase).catch(() => {})
                    }
                    className="gap-1.5 rounded-lg"
                  >
                    <FiLayers className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {expandingPhaseIds[rollingWave.nextUnexpandedPhase.id]
                        ? '正在生成下一阶段...'
                        : '进入下一阶段'}
                    </span>
                  </Button>
                </>
              ) : (
                <>
                  {typeof onGenerateNextPhase === 'function' ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        setPhaseDialogState({
                          open: true,
                          mode: 'add',
                          targetPhase: null,
                          initialTab: 'ai',
                        })
                      }
                      className="gap-1.5 rounded-lg"
                    >
                      <FiCpu className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>AI 生成下一阶段</span>
                    </Button>
                  ) : null}
                  {typeof onCreatePhase === 'function' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setPhaseDialogState({
                          open: true,
                          mode: 'add',
                          targetPhase: null,
                          initialTab: 'manual',
                        })
                      }
                      className="gap-1 rounded-lg"
                    >
                      <FiPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>手动加一阶段</span>
                    </Button>
                  ) : null}
                  {typeof onProjectStatusChange === 'function' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void onProjectStatusChange('completed')}
                      className="rounded-lg border border-rule bg-paper"
                    >
                      标记项目完成
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </section>
      ) : null}

      <div>
        {viewMode === 'list' ? renderListView() : null}
        {viewMode === 'kanban' ? renderKanbanView() : null}
        {viewMode === 'calendar' ? renderCalendarView() : null}
      </div>

      <PhaseActionDialog
        open={phaseDialogState.open}
        mode={phaseDialogState.mode}
        targetPhase={phaseDialogState.targetPhase}
        nextPhaseOrder={rollingWave.nextPhaseOrder}
        initialTab={phaseDialogState.initialTab}
        onClose={() => setPhaseDialogState((prev) => ({ ...prev, open: false }))}
        onSubmitExpand={(phase, payload) => handlePhaseExpand(phase, payload)}
        onSubmitGenerateNext={handleGenerateNextPhase}
        onSubmitManualCreate={handleCreateManualPhase}
      />
    </div>
  );
}
