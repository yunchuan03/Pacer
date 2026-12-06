'use client';

import React, {
  createContext,
  useState,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { generatePlan as generatePlanAPI, revisePlan as revisePlanAPI } from '@/services/aiProjectService';
import { createProject as createProjectAPI, getProjects } from '@/services/projectService';
import { useOptionalLayout } from '@/context/LayoutContext';
import { getCurrentUserId } from '@/services/userSession';
import {
  clearCompletedAiConversations,
  notifyCandidateProjectCreated,
} from '@/utils/aiDraftStore';
import { getCachedView, setCachedView } from '@/utils/viewCache';
import useForegroundSync from '@/hooks/useForegroundSync';
import useProjectPlanDraft from '@/hooks/useProjectPlanDraft';

const ProjectListContext = createContext(null);
const ProjectPlanContext = createContext(null);

export const useProjectList = () => {
  const context = useContext(ProjectListContext);
  if (!context) {
    throw new Error('useProjectList must be used within a ProjectProvider');
  }
  return context;
};

export const useProjectPlan = () => {
  const context = useContext(ProjectPlanContext);
  if (!context) {
    throw new Error('useProjectPlan must be used within a ProjectProvider');
  }
  return context;
};

export const useProject = () => {
  const listContext = useContext(ProjectListContext);
  const planContext = useContext(ProjectPlanContext);

  if (!listContext || !planContext) {
    throw new Error('useProject must be used within a ProjectProvider');
  }

  return useMemo(
    () => ({
      ...listContext,
      ...planContext,
    }),
    [listContext, planContext]
  );
};

export const ProjectProvider = ({ children }) => {
  const layout = useOptionalLayout();
  const setSidebarScope = layout?.setSidebarScope;

  const userId = getCurrentUserId();
  const projectsCacheKey = `projects:u${userId}`;
  const [projects, setProjects] = useState(() => getCachedView(projectsCacheKey) || []);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState(null);
  const hasProjectsRef = useRef(Array.isArray(projects) && projects.length > 0);
  hasProjectsRef.current = Array.isArray(projects) && projects.length > 0;
  const [filterStatus, setFilterStatus] = useState('all');
  const [sortBy, setSortBy] = useState('priority');
  const [sortOrder, setSortOrder] = useState('desc');

  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState(null);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState(null);
  const [draft, updateDraft] = useProjectPlanDraft(userId, planLoading || feedbackLoading);
  const { plan = null, formData: planFormData, candidateMeta: activeCandidateMeta } = draft || {};
  const setPlan = useCallback((updater) => {
    updateDraft((current) => current && {
      ...current,
      plan: typeof updater === 'function' ? updater(current.plan) : updater,
    });
  }, [updateDraft]);

  const handleFilterChange = useCallback((status) => {
    setFilterStatus(status);
  }, []);

  const handleSortChange = useCallback((sortKey) => {
    setSortOrder((currentOrder) => {
      if (sortBy === sortKey) {
        return currentOrder === 'asc' ? 'desc' : 'asc';
      }
      return sortKey === 'priority' ? 'desc' : 'asc';
    });
    setSortBy((currentSortBy) => (currentSortBy === sortKey ? currentSortBy : sortKey));
  }, [sortBy]);

  const loadProjects = useCallback(async (options = {}) => {
    const { silent = false } = options;
    const shouldShowSpinner = !silent && !hasProjectsRef.current;
    if (shouldShowSpinner) {
      setProjectsLoading(true);
    }
    setProjectsError(null);
    try {
      const fetchedProjects = await getProjects();
      setCachedView(projectsCacheKey, fetchedProjects);
      setProjects(fetchedProjects);
      return fetchedProjects;
    } catch (err) {
      setProjectsError('加载项目列表失败，请稍后重试。');
      console.error('Error loading projects:', err);
      return null;
    } finally {
      if (shouldShowSpinner) {
        setProjectsLoading(false);
      }
    }
  }, [projectsCacheKey]);

  useForegroundSync(
    useCallback(async () => Boolean(await loadProjects({ silent: true })), [loadProjects]),
    { enabled: true, pollIntervalMs: 8000 }
  );

  const generatePlan = useCallback(async (formData, candidateMeta = null) => {
    setPlanLoading(true);
    setPlanError(null);
    setFeedbackError(null);
    try {
      const newPlan = await generatePlanAPI(formData);

      if (!newPlan || !newPlan.tasks || !Array.isArray(newPlan.tasks)) {
        throw new Error('AI规划响应数据格式无效或为空');
      }

      const tasksWithOrder = newPlan.tasks.map((task, index) => ({
        ...task,
        order: task.order || index + 1,
        phase_order: task.phase_order || 1,
      }));
      const phasesWithOrder = Array.isArray(newPlan.phases)
        ? newPlan.phases.map((phase, index) => ({
            ...phase,
            order: phase.order || index + 1,
          }))
        : [];

      const normalizedPlan = { ...newPlan, phases: phasesWithOrder, tasks: tasksWithOrder };
      updateDraft({
        plan: normalizedPlan,
        formData,
        candidateMeta,
        creationKey: candidateMeta?.creationKey ||
          `plan:${Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4))).join('-')}`,
      });
      return normalizedPlan;
    } catch (err) {
      setPlanError(err?.message || '生成计划失败，请稍后重试。');
      console.error('AI规划生成错误:', err);
      return null;
    } finally {
      setPlanLoading(false);
    }
  }, [updateDraft]);

  const revisePlanWithFeedback = useCallback(async (feedback) => {
    if (!plan || !planFormData) {
      setFeedbackError('当前没有可修订的规划。');
      return null;
    }

    const trimmedFeedback = `${feedback || ''}`.trim();
    if (!trimmedFeedback) {
      setFeedbackError('请输入你希望 AI 调整的内容。');
      return null;
    }

    setFeedbackLoading(true);
    setFeedbackError(null);
    setPlanError(null);

    try {
      const revisedPlan = await revisePlanAPI({
        originalRequest: planFormData,
        currentPlan: plan,
        feedback: trimmedFeedback,
      });

      if (!revisedPlan || !Array.isArray(revisedPlan.tasks)) {
        throw new Error('AI 修订后的规划格式无效');
      }

      const tasksWithOrder = revisedPlan.tasks.map((task, index) => ({
        ...task,
        order: task.order || index + 1,
        phase_order: task.phase_order || 1,
      }));
      const phasesWithOrder = Array.isArray(revisedPlan.phases)
        ? revisedPlan.phases.map((phase, index) => ({
            ...phase,
            order: phase.order || index + 1,
          }))
        : [];

      const normalizedPlan = { ...revisedPlan, phases: phasesWithOrder, tasks: tasksWithOrder };
      setPlan(normalizedPlan);
      return normalizedPlan;
    } catch (err) {
      const message = err?.message || '反馈修订失败，请稍后重试。';
      setFeedbackError(message);
      console.error('AI规划反馈修订错误:', err);
      return null;
    } finally {
      setFeedbackLoading(false);
    }
  }, [plan, planFormData, setPlan]);

  const createProject = useCallback(async () => {
    if (!plan) {
      setPlanError('当前没有可用于创建项目的规划草稿。');
      return null;
    }
    setPlanLoading(true);
    setPlanError(null);
    try {
      const projectData = {
        ...plan.project,
        user_id: userId,
        creation_key: draft?.creationKey,
        type: plan.project.type?.toLowerCase() || planFormData?.project_type?.toLowerCase() || 'learning',
        status: plan.project.status?.toLowerCase() || 'in_progress',
        priority: plan.project.priority?.toLowerCase() || 'medium',
        success_metrics: plan.project.success_metrics,
        start_date: plan.project.start_date,
        end_date: plan.project.end_date,
        phases: plan.phases || [],
        tasks: plan.tasks,
      };

      const newProject = await createProjectAPI(projectData);
      const createdFromCandidate = activeCandidateMeta;
      updateDraft((current) => current === draft ? null : current);
      const currentUserId = getCurrentUserId();
      // 仅清理单项目立项表单与需求澄清对话；灵感梳理的对话、候选项目与待办由用户手动管理
      clearCompletedAiConversations(currentUserId);
      if (createdFromCandidate?.candidateKey) {
        notifyCandidateProjectCreated({
          userId: currentUserId,
          candidateKey: createdFromCandidate.candidateKey,
          projectId: newProject?.id ?? null,
          projectName: newProject?.name || createdFromCandidate.title || '',
        });
      }
      await loadProjects();
      return newProject;
    } catch (err) {
      setPlanError(`创建项目失败: ${err.message}`);
      console.error(err);
      return null;
    } finally {
      setPlanLoading(false);
    }
  }, [activeCandidateMeta, draft, loadProjects, plan, planFormData, updateDraft, userId]);

  const updatePlanField = useCallback((field, value) => {
    setPlan((prevPlan) => ({
      ...prevPlan,
      project: {
        ...prevPlan.project,
        [field]: value,
      },
    }));
  }, [setPlan]);

  const syncPlanTotals = useCallback((prevPlan, updatedTasks) => {
    const taskHoursByPhase = updatedTasks.reduce((acc, task) => {
      const pOrder = Number(task.phase_order || 1);
      acc[pOrder] = (acc[pOrder] || 0) + (Number(task.estimated_hours) || 0);
      return acc;
    }, {});

    const updatedPhases = Array.isArray(prevPlan.phases)
      ? prevPlan.phases.map((phase) => {
          const pOrder = Number(phase.order || 1);
          if (pOrder in taskHoursByPhase || phase.is_expanded) {
            return {
              ...phase,
              estimated_hours: Number((taskHoursByPhase[pOrder] || 0).toFixed(2)),
            };
          }
          return phase;
        })
      : [];

    const totalHours =
      updatedPhases.length > 0
        ? updatedPhases.reduce((sum, phase) => sum + (Number(phase.estimated_hours) || 0), 0)
        : updatedTasks.reduce((sum, task) => sum + (Number(task.estimated_hours) || 0), 0);

    return {
      ...prevPlan,
      phases: updatedPhases,
      tasks: updatedTasks,
      project: {
        ...prevPlan.project,
        total_estimated_hours: Number(totalHours.toFixed(2)),
      },
    };
  }, []);

  const updateTaskField = useCallback((taskIndex, field, value) => {
    setPlan((prevPlan) => {
      const updatedTasks = prevPlan.tasks.map((task, index) =>
        index === taskIndex ? { ...task, [field]: value } : task
      );

      if (field === 'estimated_hours') {
        return syncPlanTotals(prevPlan, updatedTasks);
      }

      return {
        ...prevPlan,
        tasks: updatedTasks,
      };
    });
  }, [setPlan, syncPlanTotals]);

  const addTask = useCallback(() => {
    setPlan((prevPlan) => {
      const newTask = {
        title: '新任务',
        description: '',
        estimated_hours: 2,
        phase_order: 1,
        order: (prevPlan.tasks || []).length + 1,
      };
      const updatedTasks = [...prevPlan.tasks, newTask];
      return syncPlanTotals(prevPlan, updatedTasks);
    });
  }, [setPlan, syncPlanTotals]);

  const deleteTask = useCallback((taskIndex) => {
    setPlan((prevPlan) => {
      let updatedTasks = prevPlan.tasks.filter((_, index) => index !== taskIndex);
      updatedTasks = updatedTasks.map((task, index) => ({
        ...task,
        order: index + 1,
      }));
      return syncPlanTotals(prevPlan, updatedTasks);
    });
  }, [setPlan, syncPlanTotals]);

  const projectListValue = useMemo(
    () => ({
      projects,
      loading: projectsLoading,
      error: projectsError,
      filterStatus,
      sortBy,
      sortOrder,
      loadProjects,
      handleFilterChange,
      handleSortChange,
    }),
    [
      filterStatus,
      handleFilterChange,
      handleSortChange,
      loadProjects,
      projects,
      projectsError,
      projectsLoading,
      sortBy,
      sortOrder,
    ]
  );

  const projectPlanValue = useMemo(
    () => ({
      plan,
      activeCandidateMeta,
      loading: planLoading,
      error: planError,
      feedbackLoading,
      feedbackError,
      generatePlan,
      revisePlanWithFeedback,
      createProject,
      updatePlanField,
      updateTaskField,
      addTask,
      deleteTask,
    }),
    [
      activeCandidateMeta,
      addTask,
      createProject,
      deleteTask,
      feedbackError,
      feedbackLoading,
      generatePlan,
      plan,
      planError,
      planLoading,
      revisePlanWithFeedback,
      updatePlanField,
      updateTaskField,
    ]
  );

  // 桥接侧栏/右栏（如 /create 页右栏的 AIPlanPreview）使之在不把 ProjectProvider 挂到全局 layout 的前提下仍可读取状态
  const storeRef = useRef(null);
  if (!storeRef.current) {
    storeRef.current = {
      listValue: projectListValue,
      planValue: projectPlanValue,
      listeners: new Set(),
    };
  }
  storeRef.current.listValue = projectListValue;
  storeRef.current.planValue = projectPlanValue;

  const SidebarScopeBridge = useMemo(() => {
    const store = storeRef.current;
    return function ProjectContextBridge({ children: scopedChildren }) {
      const [, forceUpdate] = useState(0);
      useEffect(() => {
        const listener = () => forceUpdate((count) => count + 1);
        store.listeners.add(listener);
        return () => {
          store.listeners.delete(listener);
        };
      }, []);

      return (
        <ProjectListContext.Provider value={store.listValue}>
          <ProjectPlanContext.Provider value={store.planValue}>
            {scopedChildren}
          </ProjectPlanContext.Provider>
        </ProjectListContext.Provider>
      );
    };
  }, []);

  useEffect(() => {
    storeRef.current.listeners.forEach((listener) => listener());
  }, [projectListValue, projectPlanValue]);

  useEffect(() => {
    if (!setSidebarScope) return undefined;
    setSidebarScope(SidebarScopeBridge);
    return () => {
      setSidebarScope(null);
    };
  }, [setSidebarScope, SidebarScopeBridge]);

  return (
    <ProjectListContext.Provider value={projectListValue}>
      <ProjectPlanContext.Provider value={projectPlanValue}>
        {children}
      </ProjectPlanContext.Provider>
    </ProjectListContext.Provider>
  );
};
