// The stored pending status covers new projects and paused work.
export const hasProjectProgress = (project) => Boolean(project && (
  project.completed_tasks > 0 || project.in_progress_tasks > 0 || project.progress > 0 ||
  project.tasks?.some((item) => ['completed', 'in_progress'].includes(item.status)) ||
  project.phases?.some((phase) => phase.status === 'completed' || phase.completed_tasks > 0)
));
export const pendingLabel = (project) => hasProjectProgress(project) ? '已暂停' : '待开始';
export const startLabel = (project) => hasProjectProgress(project) ? '恢复推进' : '开始推进';
