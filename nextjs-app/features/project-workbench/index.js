// components/ProjectWorkbench/ProjectWorkbench.js
'use client';

import { useEffect, useMemo } from 'react';
import { FaArrowDown, FaArrowUp } from 'react-icons/fa';
import { useProjectList } from '@/context/ProjectContext';
import { useLayout } from '@/context/LayoutContext';
import { useRouter } from 'next/navigation';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button } from '@/components/ui/button';
import { InlineNotice } from '@/components/ui/InlineNotice';
import WorkspaceHeader from '@/components/layout/WorkspaceHeader';
import ProjectItem from './components/ProjectItem';
import OverloadInfo from './components/OverloadInfo';

const FILTER_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'in_progress', label: '进行中' },
  { value: 'completed', label: '已完成' },
  { value: 'pending', label: '待开始 / 已暂停' },
  { value: 'archived', label: '已归档' },
];

const EMPTY_MESSAGE_MAP = {
  in_progress: '您还没有进行中的项目',
  completed: '您还没有已完成的项目',
  pending: '暂无待开始或已暂停的项目',
  archived: '您还没有已归档的项目',
  all: '没有找到匹配的项目',
};

export default function ProjectWorkbench() {
  const {
    projects,
    loading,
    error,
    filterStatus,
    sortBy,
    sortOrder,
    loadProjects,
    handleFilterChange,
    handleSortChange,
  } = useProjectList();
  const { setRightSidebarContent } = useLayout();
  const router = useRouter();

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    setRightSidebarContent({ component: OverloadInfo });

    return () => {
      setRightSidebarContent(null);
    };
  }, [setRightSidebarContent]);

  const handleCreateProject = () => {
    router.push('/create');
  };

  const projectList = useMemo(
    () => (Array.isArray(projects) ? projects : projects?.projects || []),
    [projects]
  );

  const activeProjectCount = useMemo(
    () => projectList.filter((project) => String(project.status || '').toLowerCase() !== 'archived').length,
    [projectList]
  );

  const displayedProjects = useMemo(() => {
    const processedProjects = projectList.filter((project) => {
      const status = String(project.status || '').toLowerCase();
      return filterStatus === 'all' ? status !== 'archived' : status === filterStatus;
    });

    const direction = sortOrder === 'asc' ? 1 : -1;
    if (sortBy === 'priority') {
      const priorityOrder = { low: 1, medium: 2, high: 3, urgent: 4, default: 0 };
      processedProjects.sort((a, b) => {
        const priorityA = priorityOrder[a.priority] || 0;
        const priorityB = priorityOrder[b.priority] || 0;
        return direction * (priorityA - priorityB);
      });
    } else if (sortBy === 'end_date') {
      processedProjects.sort(
        (a, b) => direction * (new Date(a.end_date) - new Date(b.end_date))
      );
    }

    return processedProjects;
  }, [filterStatus, projectList, sortBy, sortOrder]);

  const renderEmptyState = () => {
    if (projectList.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center border border-dashed border-rule bg-paper-muted/30 px-6 py-16 text-center">
          <p className="font-display text-xl font-semibold text-ink">还没有项目</p>
          <p className="mt-2.5 max-w-md text-sm leading-6 text-ink-body">
            从一个目标开始，我们会把它整理成可以执行的计划，再逐步进入日程与详情页的推进流程。
          </p>
          <div className="mt-6">
            <Button variant="secondary" onClick={handleCreateProject}>
              创建第一个项目
            </Button>
          </div>
        </div>
      );
    }

    return (
      <div className="border border-dashed border-rule bg-paper-muted/30 px-6 py-14 text-center">
        <p className="font-display text-lg font-semibold text-ink">
          {EMPTY_MESSAGE_MAP[filterStatus] || '没有符合当前筛选条件的项目。'}
        </p>
        <p className="mt-2 text-sm text-ink-body">可以切换筛选条件，或创建一个新的目标。</p>
      </div>
    );
  };

  return (
    <div className="project-workbench flex-1 space-y-6">
      <WorkspaceHeader
        eyebrow="工作台"
        title="项目工作台"
        description="按状态与优先级整理正在推进的目标，随时展开任务清单或进入详情。"
        actions={
          <Button variant="secondary" onClick={handleCreateProject}>
            新建项目
          </Button>
        }
      />

      {loading && <LoadingSpinner label="正在加载项目..." />}

      {error && (
        <InlineNotice
          tone="error"
          title="加载项目列表失败"
          action={
            <Button variant="ghost" size="sm" onClick={() => loadProjects()}>
              重试
            </Button>
          }
        >
          {error}
        </InlineNotice>
      )}

      {!loading && !error && (
        <div className="min-h-[60vh] space-y-6">
          <div className="space-y-3 border-b border-rule pb-4">
            <div className="text-sm text-ink-body">
              当前显示{' '}
              <span className="font-mono font-semibold tabular-nums text-ink">
                {displayedProjects.length}
              </span>{' '}
              /{' '}
              <span className="font-mono font-semibold tabular-nums text-ink">
                {filterStatus === 'archived' ? projectList.length : activeProjectCount}
              </span>{' '}
              个项目
            </div>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-sans text-xs tracking-[0.04em] text-ink-muted">筛选</span>
                {FILTER_OPTIONS.map((option) => {
                  const active = filterStatus === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => handleFilterChange(option.value)}
                      className={`rounded-t-md border-b-2 px-1.5 py-1 text-xs transition-colors ${
                        active
                          ? 'border-seal font-semibold text-ink'
                          : 'border-transparent text-ink-body hover:text-ink'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-sans text-xs tracking-[0.04em] text-ink-muted">排序</span>
                <button
                  type="button"
                  onClick={() => handleSortChange('priority')}
                  className={`rounded-t-md border-b-2 px-1.5 py-1 text-xs transition-colors ${
                    sortBy === 'priority'
                      ? 'border-seal font-semibold text-ink'
                      : 'border-transparent text-ink-body hover:text-ink'
                  }`}
                >
                  优先级
                </button>
                <button
                  type="button"
                  onClick={() => handleSortChange('end_date')}
                  className={`rounded-t-md border-b-2 px-1.5 py-1 text-xs transition-colors ${
                    sortBy === 'end_date'
                      ? 'border-seal font-semibold text-ink'
                      : 'border-transparent text-ink-body hover:text-ink'
                  }`}
                >
                  截止时间
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleSortChange(sortBy)}
                  aria-label={sortOrder === 'asc' ? '升序' : '降序'}
                  className="px-2 py-1"
                >
                  {sortOrder === 'asc' ? (
                    <FaArrowUp className="text-[10px]" aria-hidden="true" />
                  ) : (
                    <FaArrowDown className="text-[10px]" aria-hidden="true" />
                  )}
                </Button>
              </div>
            </div>
          </div>

          {displayedProjects.length > 0 ? (
            <ul className="project-list w-full space-y-4">
              {displayedProjects.map((project) => (
                <li key={project.id} className="w-full">
                  <ProjectItem project={project} onProjectUpdate={loadProjects} />
                </li>
              ))}
            </ul>
          ) : (
            renderEmptyState()
          )}
        </div>
      )}
    </div>
  );
}
