'use client';

import React, { Suspense, useCallback, useEffect } from 'react';
import { useProjectList, useProjectPlan } from '@/context/ProjectContext';
import { useLayout } from '@/context/LayoutContext';
import {
  compileIdeaDraftToPlanRequest,
  getIdeaCandidateCreationKey,
  getIdeaCandidateKey,
} from '@/lib/pi-kernel/clientHelpers';
import { getCurrentUserId } from '@/services/userSession';
import { batchApproveCandidateProjects } from './utils/batchApproveCandidates';

import CreateProjectForm from './components/CreateProjectForm';
import AIPlanPreview from './components/AIPlanPreview';
import CreateProjectSidebar from './components/CreateProjectSidebar';

export default function CreateProjectPage() {
  const { loadProjects } = useProjectList();
  const { generatePlan, loading } = useProjectPlan();
  const { setSidebarContent, setRightSidebarContent } = useLayout();

  useEffect(() => {
    setSidebarContent({ component: CreateProjectSidebar });
    setRightSidebarContent({ component: AIPlanPreview });

    return () => {
      setSidebarContent(null);
      setRightSidebarContent(null);
    };
  }, [setSidebarContent, setRightSidebarContent]);

  // 灵感梳理里批准某个候选项目：直接编译成完整请求并生成计划，不再让用户回表单重填一遍
  const handleApproveCandidate = useCallback(
    (projectDraft) => {
      const planRequest = compileIdeaDraftToPlanRequest(projectDraft, {
        userId: getCurrentUserId(),
      });
      if (!planRequest.goal) {
        return;
      }
      generatePlan(planRequest, {
        candidateKey: getIdeaCandidateKey(projectDraft),
        creationKey: getIdeaCandidateCreationKey(projectDraft),
        title: projectDraft?.title || projectDraft?.goal || '',
      });
    },
    [generatePlan]
  );

  // 一键批准所有候选项目：顺序调用 AI 生成规划并入库，绝不清空灵感助手对话与其余记录
  const handleApproveAllCandidates = useCallback(
    async (projectDrafts, callbacks = {}) => {
      const result = await batchApproveCandidateProjects(projectDrafts, {
        userId: getCurrentUserId(),
        onProgress: callbacks.onProgress,
        onItemSuccess: callbacks.onItemSuccess,
        onItemError: callbacks.onItemError,
      });
      if (result.succeeded.length > 0) {
        await loadProjects({ silent: true });
      }
      return result;
    },
    [loadProjects]
  );

  const handleProjectMutated = useCallback(() => {
    loadProjects({ silent: true });
  }, [loadProjects]);

  return (
    <div className="w-full h-full">
      <Suspense fallback={null}>
        <CreateProjectForm
          onGeneratePlan={generatePlan}
          loading={loading}
          onApproveCandidate={handleApproveCandidate}
          onApproveAllCandidates={handleApproveAllCandidates}
          onProjectMutated={handleProjectMutated}
        />
      </Suspense>
    </div>
  );
}
