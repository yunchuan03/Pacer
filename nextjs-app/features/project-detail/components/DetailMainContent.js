'use client';

import React from 'react';

import DetailOverview from './DetailOverview';
import TaskList from './TaskList';
import WorkspaceHeader from '@/components/layout/WorkspaceHeader';
import AIAssistTrigger from '@/components/ai/AIAssistTrigger';

const PlaceholderPanel = ({ title }) => (
  <div className="rounded-sm border border-dashed border-rule bg-paper-muted p-6">
    <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
    <p className="mt-2 font-sans text-sm leading-6 text-ink-body">该功能暂未开放。</p>
  </div>
);

const DetailMainContent = ({
  activeView,
  project,
  onTaskComplete,
  onTaskUpdate,
  onTaskDelete,
  onTaskStatusChange,
  onSubtaskStatusChange,
  onTaskDecompose,
  onExpandPhase,
  onCreatePhase,
  onGenerateNextPhase,
  onProjectMetaUpdate,
  onProjectStatusChange,
  refreshTasks,
}) => {
  const renderContent = () => {
    switch (activeView) {
      case '概览':
        return (
          <DetailOverview
            project={project}
            onTaskComplete={onTaskComplete}
            onExpandPhase={onExpandPhase}
            onCreatePhase={onCreatePhase}
            onGenerateNextPhase={onGenerateNextPhase}
            onProjectStatusChange={onProjectStatusChange}
          />
        );
      case '任务':
        return (
          <TaskList
            tasks={project.tasks || []}
            phases={project.phases || []}
            projectId={project.id}
            projectName={project.name || ''}
            projectStatus={project.status}
            onTaskUpdate={onTaskUpdate}
            onTaskDelete={onTaskDelete}
            onTaskStatusChange={onTaskStatusChange}
            onSubtaskStatusChange={onSubtaskStatusChange}
            onTaskDecompose={onTaskDecompose}
            onExpandPhase={onExpandPhase}
            onCreatePhase={onCreatePhase}
            onGenerateNextPhase={onGenerateNextPhase}
            onProjectStatusChange={onProjectStatusChange}
            refreshTasks={refreshTasks}
          />
        );
      case '文件':
        return <PlaceholderPanel title="相关文档" />;
      case '讨论':
        return <PlaceholderPanel title="讨论区" />;
      case '分析':
        return <PlaceholderPanel title="数据分析" />;
      case '设置':
        return <PlaceholderPanel title="项目设置" />;
      default:
        return (
          <DetailOverview
            project={project}
            onTaskComplete={onTaskComplete}
            onExpandPhase={onExpandPhase}
            onCreatePhase={onCreatePhase}
            onGenerateNextPhase={onGenerateNextPhase}
            onProjectStatusChange={onProjectStatusChange}
          />
        );
    }
  };

  const headerActions =
    typeof onProjectMetaUpdate === 'function' ? (
      <AIAssistTrigger
        scene="project_meta"
        size="sm"
        buttonLabel="AI 帮我想命名与定位"
        dialogTitle="AI 帮我优化项目名称与方向"
        dialogDescription="思考项目名称、核心范围与具体交付描述，采纳后将直接更新项目信息。"
        fieldLabel="项目名称"
        currentValue={project?.name || ''}
        secondaryValue={project?.description || ''}
        secondaryLabel="项目描述"
        context={{
          项目类型: project?.type || '',
          当前进度: `${Math.round(project?.progress || 0)}%`,
        }}
        onApply={async (suggestion) => {
          const updates = { name: suggestion.value };
          if (suggestion.secondary_value) {
            updates.description = suggestion.secondary_value;
          }
          await onProjectMetaUpdate(updates);
        }}
      />
    ) : null;

  return (
    <div className="space-y-8">
      <WorkspaceHeader
        eyebrow="项目工作区"
        title={project?.name || '项目详情'}
        description={activeView === '概览' ? project?.description : null}
        actions={headerActions}
        align="start"
      />
      {renderContent()}
    </div>
  );
};

export default DetailMainContent;
