'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { FiEdit3, FiFeather } from 'react-icons/fi';
import WorkspaceHeader from '@/components/layout/WorkspaceHeader';
import {
  compileIdeaDraftToGoalForm,
  getIdeaCandidateCreationKey,
  getIdeaCandidateKey,
} from '@/lib/pi-kernel/clientHelpers';
import { getCurrentUserId } from '@/services/userSession';
import { aiDraftKeys } from '@/utils/aiDraftStore';
import usePersistedState from '@/hooks/usePersistedState';
import GoalForm from './GoalForm';
import IdeaTriageWorkspace from './IdeaTriageWorkspace';

const MODES = [
  { key: 'triage', label: 'AI 灵感梳理', icon: FiFeather },
  { key: 'form', label: '直接立项', icon: FiEdit3 },
];

export default function CreateProjectForm({
  onGeneratePlan,
  loading,
  onApproveCandidate,
  onApproveAllCandidates,
  onProjectMutated,
}) {
  const searchParams = useSearchParams();
  const modeParam = searchParams?.get('mode');
  const [activeMode, setActiveMode] = useState(() => (modeParam === 'form' ? 'form' : 'triage'));
  const [hasMountedForm, setHasMountedForm] = useState(() => modeParam === 'form');

  const userId = getCurrentUserId();
  // 已从灵感梳理切到表单的候选项目草稿，也跟着一起跨页面保留
  const { value: selectedDraft, setValue: setSelectedDraft } = usePersistedState(
    aiDraftKeys.pendingProjectDraft(userId),
    null
  );

  useEffect(() => {
    if (modeParam === 'triage' || modeParam === 'form') {
      setActiveMode(modeParam);
      if (modeParam === 'form') {
        setHasMountedForm(true);
      }
    }
  }, [modeParam]);

  useEffect(() => {
    if (activeMode === 'form' || selectedDraft) {
      setHasMountedForm(true);
    }
  }, [activeMode, selectedDraft]);

  const handleSelectProjectDraft = (draft) => {
    setHasMountedForm(true);
    setSelectedDraft(draft);
    setActiveMode('form');
  };

  // 批准候选项目时，同时把信息回填到表单，用户随后回看/微调时表单不是空的
  const handleApproveProject = (project) => {
    const compiled = compileIdeaDraftToGoalForm(project);
    setHasMountedForm(true);
    setSelectedDraft({
      ...compiled,
      id: project.id || `draft-${Date.now()}`,
      title: project.title || compiled.goal,
      candidateKey: getIdeaCandidateKey(project),
      creationKey: getIdeaCandidateCreationKey(project),
    });
    onApproveCandidate?.(project);
  };

  return (
    <div className="w-full space-y-5">
      <WorkspaceHeader
        eyebrow="创建计划"
        title={activeMode === 'triage' ? '灵感梳理' : '新建项目'}
      />

      <div
        role="tablist"
        aria-label="创建方式切换"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-rule bg-paper-muted/50 p-1"
      >
        {MODES.map((item) => {
          const Icon = item.icon;
          const active = activeMode === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveMode(item.key)}
              className={`flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'border border-rule bg-paper text-ink shadow-sm'
                  : 'border border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-seal' : ''}`} aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/*
        两个工作区都保持挂载、只用 CSS 切显示：
        切回「直接立项」或再切回「灵感梳理」时，对话内容与输入草稿都不会丢失。
        离开本页去其它页面时，则由各处的本地暂存负责恢复。
      */}
      <div hidden={activeMode !== 'triage'}>
        <IdeaTriageWorkspace
          onSelectProjectDraft={handleSelectProjectDraft}
          onApproveProject={handleApproveProject}
          onApproveAllProjects={onApproveAllCandidates}
          onProjectMutated={onProjectMutated}
          isApproving={Boolean(loading)}
        />
      </div>

      <div hidden={activeMode !== 'form'}>
        {hasMountedForm ? (
          <Suspense fallback={null}>
            <GoalForm
              generatePlan={onGeneratePlan}
              loading={loading}
              draft={selectedDraft}
              onClearDraft={() => setSelectedDraft(null)}
            />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}
