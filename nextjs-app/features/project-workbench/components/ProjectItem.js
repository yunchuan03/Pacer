// components/ProjectWorkbench/ProjectItem.js
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FaChevronDown } from 'react-icons/fa';
import { FiArchive, FiRotateCcw, FiTrash2 } from 'react-icons/fi';
import SubtaskContainer from './SubtaskContainer';
import EditableStatus from './EditableStatus';
import EditablePriority from './EditablePriority';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { format, differenceInDays, parseISO } from 'date-fns';
import { deleteProject, updateProject, updateProjectStatus } from '@/services/projectService';
import { getTasks } from '@/services/taskService';

export default function ProjectItem({ project, onProjectUpdate }) {
  const [tasks, setTasks] = useState([]);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [hasFetchedTasks, setHasFetchedTasks] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const isFetchingRef = useRef(false);

  const fetchTasks = useCallback(
    async (shouldUpdateParent = false) => {
      if (!project.id || isFetchingRef.current) return;
      isFetchingRef.current = true;
      try {
        const response = await getTasks({ project_id: project.id });
        const fetchedTasks = Array.isArray(response?.tasks)
          ? response.tasks
          : Array.isArray(response)
          ? response
          : [];
        const orderedTasks = [...fetchedTasks].sort((leftTask, rightTask) => {
          const leftOrder = leftTask?.order ?? Number.MAX_SAFE_INTEGER;
          const rightOrder = rightTask?.order ?? Number.MAX_SAFE_INTEGER;
          return leftOrder - rightOrder;
        });
        setTasks(orderedTasks);
        setHasFetchedTasks(true);
        if (shouldUpdateParent && onProjectUpdate) {
          onProjectUpdate({ silent: true });
        }
      } catch (error) {
        console.error(`获取项目 #${project.id} 的任务失败:`, error);
        setTasks([]);
      } finally {
        isFetchingRef.current = false;
      }
    },
    [onProjectUpdate, project.id]
  );

  useEffect(() => {
    if (isPreviewOpen && !hasFetchedTasks) {
      fetchTasks(false);
    }
  }, [fetchTasks, hasFetchedTasks, isPreviewOpen]);

  useEffect(() => {
    setTasks([]);
    setHasFetchedTasks(false);
    setIsPreviewOpen(false);
    isFetchingRef.current = false;
  }, [project.id]);

  const handleUpdate = async (projectId, data) => {
    try {
      const updatedFields = { ...project, ...data };
      await updateProject(projectId, updatedFields);
      onProjectUpdate?.({ silent: true });
    } catch (error) {
      console.error(`更新项目 #${projectId} 失败:`, error);
    }
  };

  const handleUpdateStatus = async (projectId, newStatus) => {
    try {
      await updateProjectStatus(projectId, newStatus);
      onProjectUpdate?.({ silent: true });
    } catch (error) {
      console.error('更新项目状态失败:', error);
    }
  };

  const isArchived = String(project.status || '').toLowerCase() === 'archived';

  const handleToggleArchive = async () => {
    if (isArchiving) return;
    setIsArchiving(true);
    try {
      const nextStatus = isArchived ? 'in_progress' : 'archived';
      const result = await updateProjectStatus(project.id, nextStatus);
      if (!result?.error) {
        onProjectUpdate?.({ silent: true });
      }
    } catch (error) {
      console.error('归档状态更新失败:', error);
    } finally {
      setIsArchiving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      const result = await deleteProject(project.id);
      if (!result?.error) {
        setIsDeleteConfirmOpen(false);
        onProjectUpdate?.({ silent: true });
      }
    } catch (error) {
      console.error('删除项目失败:', error);
    } finally {
      setIsDeleting(false);
    }
  };

  const calculateProgress = (currentProject) => {
    if (currentProject.progress !== undefined && !isNaN(parseFloat(currentProject.progress))) {
      return parseFloat(currentProject.progress);
    }
    if (currentProject.total_tasks > 0) {
      return (currentProject.completed_tasks / currentProject.total_tasks) * 100;
    }
    return 0;
  };

  const progress = Math.max(0, Math.min(100, calculateProgress(project)));

  const getDueDateInfo = (dueDateStr) => {
    if (!dueDateStr) return { text: '无截止日期', colorClass: 'text-ink-muted' };

    const dueDate = parseISO(dueDateStr);
    const today = new Date();
    const daysRemaining = differenceInDays(dueDate, today);

    let colorClass = 'text-ink-muted';
    if (daysRemaining < 0 || daysRemaining <= 3) {
      colorClass = 'text-seal';
    } else if (daysRemaining <= 7) {
      colorClass = 'text-ochre';
    } else {
      colorClass = 'text-moss';
    }

    return {
      text: `截止于 ${format(dueDate, 'yyyy-MM-dd')}`,
      colorClass,
    };
  };

  const progressBarColor = progress >= 80 || project.status === 'completed' ? 'bg-moss' : 'bg-ink';
  const dueDateInfo = getDueDateInfo(project.end_date);
  const completedCount = project.completed_tasks || 0;
  const totalCount = project.total_tasks || 0;
  const description = project.description || '先进入详情页，再逐步推进任务与日程。';

  const handlePreviewToggle = () => {
    setIsPreviewOpen((prev) => !prev);
  };

  return (
    <article className="group w-full rounded-md border border-rule bg-paper p-5 transition-colors hover:bg-paper-muted/60">
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-6">
          <div className="w-full min-w-0 space-y-2.5">
            <div className="w-full space-y-1.5">
              <Link
                href={`/projects/${project.id}`}
                className="block w-full rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink"
              >
                <h3 className="break-words font-display text-xl font-semibold tracking-tight text-ink transition-colors hover:text-seal">
                  {project.name}
                </h3>
              </Link>
              <p className="w-full break-words font-sans text-sm leading-6 text-ink-body">{description}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-sans text-xs tabular-nums text-ink-muted">
              <span className={dueDateInfo.colorClass}>
                {dueDateInfo.text}
              </span>
              <span>
                {completedCount}/{totalCount} 已完成
              </span>
              <span>进度 {Math.round(progress)}%</span>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-start justify-between gap-3 lg:w-[280px] lg:justify-end">
            <div className="w-[172px] space-y-2">
              <EditableStatus
                project={project}
                onUpdate={(projectId, data) => handleUpdateStatus(projectId, data.status)}
              />
              <EditablePriority project={project} onUpdate={handleUpdate} />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={isPreviewOpen ? '收起任务' : '展开任务'}
                aria-expanded={isPreviewOpen}
                onClick={handlePreviewToggle}
                className="w-[76px] shrink-0 justify-center rounded-lg border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink-body hover:text-ink"
              >
                <span>{isPreviewOpen ? '收起' : '任务'}</span>
                <FaChevronDown
                  aria-hidden="true"
                  className={`text-[10px] transition-transform duration-300 ${
                    isPreviewOpen ? 'rotate-180' : 'rotate-0'
                  }`}
                />
              </Button>
              <div className="flex items-center gap-1 transition-opacity duration-150 lg:opacity-55 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                <button
                  type="button"
                  disabled={isArchiving}
                  onClick={() => void handleToggleArchive()}
                  title={isArchived ? '取消归档' : '归档项目'}
                  aria-label={isArchived ? `取消归档项目 ${project.name}` : `归档项目 ${project.name}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted transition-colors hover:border-rule hover:bg-paper hover:text-ink disabled:opacity-40"
                >
                  {isArchived ? (
                    <FiRotateCcw className="h-3.5 w-3.5 text-moss" aria-hidden="true" />
                  ) : (
                    <FiArchive className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setIsDeleteConfirmOpen(true)}
                  title="删除项目"
                  aria-label={`删除项目 ${project.name}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted transition-colors hover:border-seal/30 hover:bg-seal-soft hover:text-seal disabled:opacity-40"
                >
                  <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-sans text-xs text-ink-muted">
            <span>项目进度</span>
            <span className="font-sans font-medium tabular-nums text-ink">{Math.round(progress)}%</span>
          </div>
          <div className="progress-bar h-1.5 w-full overflow-hidden rounded-full bg-paper-muted">
            <div
              className={`progress-bar-fill h-1.5 rounded-full transition-all duration-300 ${progressBarColor}`}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <div
          aria-hidden={!isPreviewOpen}
          className={`grid overflow-hidden transition-all duration-300 ${
            isPreviewOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            <SubtaskContainer tasks={tasks} onTaskUpdate={() => fetchTasks(true)} />
          </div>
        </div>
      </div>

      {isDeleteConfirmOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isDeleting) {
              setIsDeleteConfirmOpen(false);
            }
          }}
        >
          <ConfirmDialog
            title="删除项目"
            description={`您确定要永久删除项目“${project.name}”吗？其下阶段、任务及关联日程都将一并删除，此操作无法撤销。`}
            confirmLabel="确认删除"
            cancelLabel="取消"
            tone="danger"
            loading={isDeleting}
            onCancel={() => {
              if (!isDeleting) {
                setIsDeleteConfirmOpen(false);
              }
            }}
            onConfirm={() => void handleConfirmDelete()}
          />
        </div>
      ) : null}
    </article>
  );
}
