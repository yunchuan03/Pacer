'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { unwrapApiResult } from '@/services/http';
import { getCurrentUserId } from '@/services/userSession';
import { getCachedView, setCachedView } from '@/utils/viewCache';
import useForegroundSync from '@/hooks/useForegroundSync';
import {
  createProjectPhase,
  expandProjectPhase,
  generateNextProjectPhase,
  getProject,
  updateProject,
  updateProjectStatus,
} from '@/services/projectService';
import { getTasks, updateTask, deleteTask, updateTaskStatus } from '@/services/taskService';
import { decomposeTaskForSchedule, updateScheduleSubtaskStatus } from '@/services/scheduleApi';

import { useLayout } from '@/context/LayoutContext';

import LoadingSpinner from '@/components/ui/LoadingSpinner';
import InlineNotice from '@/components/ui/InlineNotice';
import { Button } from '@/components/ui/button';
import ProjectDetailSidebar from './components/ProjectDetailSidebar';
import DetailMainContent from './components/DetailMainContent';
import ProjectDetailRightSidebar from './components/ProjectDetailRightSidebar';

const syncProjectTaskMetrics = (prevProject, nextTasks) => {
  const totalTasks = nextTasks.length;
  const completedTasks = nextTasks.filter(
    (task) => task.status === 'completed' || task.status === 'done'
  ).length;
  const inProgressTasks = nextTasks.filter((task) => task.status === 'in_progress').length;
  const pendingTasks = Math.max(0, totalTasks - completedTasks - inProgressTasks);
  const totalEstimatedHours = nextTasks.reduce(
    (sum, task) => sum + (Number(task.estimated_hours) || 0),
    0
  );
  const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  return {
    ...prevProject,
    tasks: nextTasks,
    total_tasks: totalTasks,
    completed_tasks: completedTasks,
    in_progress_tasks: inProgressTasks,
    pending_tasks: pendingTasks,
    total_estimated_hours: totalEstimatedHours || prevProject.total_estimated_hours,
    progress,
  };
};

export default function ProjectDetail() {
  const params = useParams();
  const { id } = params;

  const detailCacheKey = id ? `project-detail:u${getCurrentUserId()}:${id}` : null;
  const cachedInitial = detailCacheKey ? getCachedView(detailCacheKey) : undefined;
  const [project, setProject] = useState(() => cachedInitial || null);
  const [loading, setLoading] = useState(() => !cachedInitial);
  const [error, setError] = useState(null);
  const [activeView, setActiveView] = useState('概览');
  const hasProjectRef = useRef(Boolean(project));
  hasProjectRef.current = Boolean(project);

  const { setSidebarContent, setRightSidebarContent } = useLayout();

  const loadProject = useCallback(async () => {
    if (!id) return;

    const showSpinner = !hasProjectRef.current;
    try {
      if (showSpinner) {
        setLoading(true);
      }
      setError(null);

      // 并行拉取项目详情与任务列表，减少一次串行 RTT
      const [{ data: projectData, error: projectError }, tasksData] = await Promise.all([
        getProject(id),
        getTasks(id),
      ]);
      if (projectError) {
        throw new Error(projectError);
      }

      const normalizedTasks = Array.isArray(tasksData)
        ? tasksData
        : Array.isArray(tasksData?.tasks)
        ? tasksData.tasks
        : [];

      const hydratedProject = { ...projectData, tasks: normalizedTasks };
      if (detailCacheKey) {
        setCachedView(detailCacheKey, hydratedProject);
      }
      setProject(hydratedProject);
    } catch (err) {
      setError(`项目或任务加载失败：${err.message}`);
      return false;
    } finally {
      if (showSpinner) {
        setLoading(false);
      }
    }
  }, [detailCacheKey, id]);

  useEffect(() => {
    if (id) {
      loadProject();
    }
  }, [id, loadProject]);

  useForegroundSync(loadProject, { enabled: Boolean(id), pollIntervalMs: 8000 });

  useEffect(() => {
    if (project) {
      setSidebarContent({
        component: ProjectDetailSidebar,
        props: {
          activeView,
          onNavigate: setActiveView,
          project,
        },
      });
    }
  }, [project, activeView, setSidebarContent]);

  useEffect(() => {
    if (project) {
      setRightSidebarContent({
        component: ProjectDetailRightSidebar,
        props: {
          project,
        },
      });
    }
  }, [project, setRightSidebarContent]);

  useEffect(() => {
    return () => {
      setSidebarContent(null);
      setRightSidebarContent(null);
    };
  }, [setSidebarContent, setRightSidebarContent]);

  const handleTaskComplete = useCallback(() => loadProject(), [loadProject]);

  const handleTaskUpdate = useCallback(
    async (taskId, updatedFields) => {
      const updatedTask = unwrapApiResult(
        await updateTask(taskId, updatedFields),
        '更新任务失败'
      );
      if (!updatedTask) {
        await loadProject();
        return;
      }
      setProject((prevProject) => {
        if (!prevProject) return prevProject;
        const nextTasks = (prevProject.tasks || []).map((task) =>
          task.id === taskId ? { ...task, ...updatedTask } : task
        );
        return syncProjectTaskMetrics(prevProject, nextTasks);
      });
    },
    [loadProject]
  );

  const handleTaskDelete = useCallback(async (taskId) => {
    unwrapApiResult(await deleteTask(taskId), '删除任务失败');
    setProject((prevProject) => {
      if (!prevProject) return prevProject;
      const nextTasks = (prevProject.tasks || []).filter((task) => task.id !== taskId);
      return syncProjectTaskMetrics(prevProject, nextTasks);
    });
  }, []);

  const handleTaskStatusChange = useCallback(
    async (taskId, status) => {
      unwrapApiResult(
        await updateTaskStatus(taskId, status),
        '更新任务状态失败'
      );
      await loadProject();
    },
    [loadProject]
  );

  const handleSubtaskStatusChange = useCallback(
    async (taskId, subtaskId, status) => {
      const updatedSubtask = unwrapApiResult(
        await updateScheduleSubtaskStatus(subtaskId, status),
        '更新子任务状态失败'
      );

      setProject((prevProject) => {
        if (!prevProject) return prevProject;
        const nextTasks = (prevProject.tasks || []).map((task) => {
          if (task.id !== taskId) return task;
          const nextSubtasks = (task.subtasks || []).map((subtask) =>
            subtask.id === subtaskId
              ? { ...subtask, ...(updatedSubtask || {}), status: updatedSubtask?.status || status }
              : subtask
          );
          return { ...task, subtasks: nextSubtasks };
        });
        return { ...prevProject, tasks: nextTasks };
      });
      await loadProject();
    },
    [loadProject]
  );

  const handleTaskDecompose = useCallback(
    async (taskId) => {
      const decompositionResult = await decomposeTaskForSchedule(taskId);
      const updatedTask = decompositionResult?.task;

      if (updatedTask) {
        setProject((prevProject) => {
          if (!prevProject) return prevProject;
          const nextTasks = (prevProject.tasks || []).map((task) =>
            task.id === taskId ? { ...task, ...updatedTask } : task
          );
          return syncProjectTaskMetrics(prevProject, nextTasks);
        });
      } else {
        await loadProject();
      }

      return decompositionResult;
    },
    [loadProject]
  );

  const handleProjectMetaUpdate = useCallback(
    async (updates) => {
      if (!id || !updates) return null;
      const updatedProject = unwrapApiResult(
        await updateProject(id, updates),
        '更新项目信息失败'
      );
      if (updatedProject) {
        setProject((prevProject) =>
          prevProject
            ? {
                ...prevProject,
                ...updatedProject,
                tasks: prevProject.tasks,
                phases: prevProject.phases,
              }
            : prevProject
        );
      } else {
        await loadProject();
      }
      return updatedProject;
    },
    [id, loadProject]
  );

  const handleProjectStatusChange = useCallback(
    async (nextStatus) => {
      if (!id || !nextStatus) return null;
      const updatedProject = unwrapApiResult(
        await updateProjectStatus(id, nextStatus),
        '更新项目状态失败'
      );

      if (updatedProject) {
        setProject((prevProject) =>
          prevProject
            ? {
                ...prevProject,
                ...updatedProject,
                tasks: prevProject.tasks,
              }
            : prevProject
        );
      } else {
        await loadProject();
      }
      return updatedProject;
    },
    [id, loadProject]
  );

  const handleExpandPhase = useCallback(
    async (phaseId, payload = {}) => {
      if (!id || !phaseId) return null;
      const expandResult = unwrapApiResult(
        await expandProjectPhase(id, phaseId, payload),
        '展开阶段任务失败'
      );

      if (expandResult?.project) {
        const createdTasks = Array.isArray(expandResult.created_tasks) ? expandResult.created_tasks : [];
        setProject((prevProject) => {
          if (!prevProject) return prevProject;
          const existingTasks = Array.isArray(prevProject.tasks) ? prevProject.tasks : [];
          const existingIds = new Set(existingTasks.map((t) => t.id));
          const mergedTasks = [
            ...existingTasks,
            ...createdTasks.filter((t) => !existingIds.has(t.id)),
          ];
          return {
            ...prevProject,
            ...expandResult.project,
            tasks: mergedTasks,
          };
        });
      } else {
        await loadProject();
      }

      return expandResult;
    },
    [id, loadProject]
  );

  const handleCreatePhase = useCallback(
    async (payload) => {
      if (!id || !payload) return null;
      const createResult = unwrapApiResult(
        await createProjectPhase(id, payload),
        '创建项目阶段失败'
      );
      if (createResult?.project) {
        setProject((prevProject) =>
          prevProject
            ? {
                ...prevProject,
                ...createResult.project,
                tasks: prevProject.tasks,
              }
            : prevProject
        );
      } else {
        await loadProject();
      }
      return createResult;
    },
    [id, loadProject]
  );

  const handleGenerateNextPhase = useCallback(
    async (payload = {}) => {
      if (!id) return null;
      const generateResult = unwrapApiResult(
        await generateNextProjectPhase(id, payload),
        'AI 生成下一阶段失败'
      );
      if (generateResult?.project) {
        const createdTasks = Array.isArray(generateResult.created_tasks)
          ? generateResult.created_tasks
          : [];
        setProject((prevProject) => {
          if (!prevProject) return prevProject;
          const existingTasks = Array.isArray(prevProject.tasks) ? prevProject.tasks : [];
          const existingIds = new Set(existingTasks.map((t) => t.id));
          return {
            ...prevProject,
            ...generateResult.project,
            tasks: [...existingTasks, ...createdTasks.filter((t) => !existingIds.has(t.id))],
          };
        });
      } else {
        await loadProject();
      }
      return generateResult;
    },
    [id, loadProject]
  );

  if (loading) {
    return (
      <div className="flex min-h-[240px] items-center justify-center">
        <LoadingSpinner label="正在加载项目..." />
      </div>
    );
  }

  if (error) {
    return (
      <InlineNotice
        tone="error"
        action={
          <Button variant="danger" size="sm" onClick={loadProject}>
            重试
          </Button>
        }
      >
        {error}
      </InlineNotice>
    );
  }

  if (!project) {
    return (
      <InlineNotice
        tone="warning"
        action={
          <Link href="/" className="text-xs font-medium text-ink underline underline-offset-2">
            返回工作台
          </Link>
        }
      >
        未找到项目。
      </InlineNotice>
    );
  }

  return (
    <DetailMainContent
      project={project}
      activeView={activeView}
      onTaskComplete={handleTaskComplete}
      onTaskUpdate={handleTaskUpdate}
      onTaskDelete={handleTaskDelete}
      onTaskStatusChange={handleTaskStatusChange}
      onSubtaskStatusChange={handleSubtaskStatusChange}
      onTaskDecompose={handleTaskDecompose}
      onExpandPhase={handleExpandPhase}
      onCreatePhase={handleCreatePhase}
      onGenerateNextPhase={handleGenerateNextPhase}
      onProjectMetaUpdate={handleProjectMetaUpdate}
      onProjectStatusChange={handleProjectStatusChange}
      refreshTasks={loadProject}
    />
  );
}
