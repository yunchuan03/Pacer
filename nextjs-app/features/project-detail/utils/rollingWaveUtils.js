/**
 * 滚动波规划（Rolling Wave）阶段推进状态纯函数。
 * 桌面端与移动端 100% 复用，保持双端判定口径完全一致。
 */

const isTaskDone = (status) => ['completed', 'done'].includes(String(status || '').toLowerCase());

export function getRollingWaveSummary(phases = [], tasks = []) {
  const safePhases = Array.isArray(phases)
    ? [...phases].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    : [];
  const safeTasks = Array.isArray(tasks) ? tasks : [];

  const phaseEntries = safePhases.map((phase, index) => {
    const phaseTasks = safeTasks.filter((task) => task.phase_id === phase.id);
    const totalTasks = phaseTasks.length > 0 ? phaseTasks.length : Number(phase.total_tasks) || 0;
    const completedTasks =
      phaseTasks.length > 0
        ? phaseTasks.filter((task) => isTaskDone(task.status)).length
        : Number(phase.completed_tasks) || 0;
    const isExpanded = Boolean(phase.is_expanded || phaseTasks.length > 0);
    const isCompleted =
      String(phase.status || '').toLowerCase() === 'completed' ||
      (isExpanded && totalTasks > 0 && completedTasks >= totalTasks);
    const progress =
      totalTasks > 0
        ? Math.round((completedTasks / totalTasks) * 100)
        : Math.round(Number(phase.progress) || 0);

    return {
      phase,
      order: Number(phase.order) || index + 1,
      tasks: phaseTasks,
      totalTasks,
      completedTasks,
      isExpanded,
      isCompleted,
      progress,
    };
  });

  const expandedEntries = phaseEntries.filter((entry) => entry.isExpanded);
  const completedPhaseCount = phaseEntries.filter((entry) => entry.isCompleted).length;
  const nextUnexpandedEntry = phaseEntries.find((entry) => !entry.isExpanded) || null;
  const hasIncompleteTaskInExpanded = expandedEntries.some((entry) => !entry.isCompleted);
  const lastCompletedExpandedEntry =
    [...expandedEntries].reverse().find((entry) => entry.isCompleted) || null;

  const allExpandedCompleted =
    expandedEntries.length > 0 && !hasIncompleteTaskInExpanded;
  const allTasksCompleted =
    safeTasks.length > 0 && safeTasks.every((task) => isTaskDone(task.status));
  const allPhasesCompleted =
    phaseEntries.length > 0
      ? phaseEntries.every((entry) => entry.isCompleted)
      : allTasksCompleted;

  // 当前已展开阶段刚全部完成，提示用户进入下一阶段（展开大纲或追加新阶段）
  const readyForNextWave =
    allExpandedCompleted || (phaseEntries.length === 0 && allTasksCompleted);

  const nextPhaseOrder =
    phaseEntries.length > 0
      ? Math.max(...phaseEntries.map((entry) => entry.order)) + 1
      : 1;

  return {
    phaseEntries,
    completedPhaseCount,
    totalPhaseCount: phaseEntries.length,
    nextUnexpandedPhase: nextUnexpandedEntry?.phase || null,
    lastCompletedPhase: lastCompletedExpandedEntry?.phase || null,
    allExpandedCompleted,
    allPhasesCompleted,
    readyForNextWave,
    nextPhaseOrder,
  };
}
