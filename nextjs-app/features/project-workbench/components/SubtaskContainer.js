import { updateTaskStatus } from '@/services/taskService';

export default function SubtaskContainer({ tasks, onTaskUpdate }) {
  const getTaskStatusStyle = (status) => {
    return status === 'completed'
      ? 'line-through decoration-ink-muted text-ink-muted'
      : 'text-ink-body';
  };

  const handleTaskClick = async (task) => {
    const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
    try {
      await updateTaskStatus(task.id, nextStatus);
      if (onTaskUpdate) {
        onTaskUpdate();
      }
    } catch (error) {
      console.error(`更新任务 #${task.id} 状态失败:`, error);
    }
  };

  return (
    <div className="border-t border-rule pt-4">
      <div className="space-y-3">
        <h4 className="font-display text-base font-semibold text-ink">任务预览</h4>
        {tasks && tasks.length > 0 ? (
          <ul className="space-y-1.5">
            {tasks.map((task) => (
              <li key={task.id} className="border-b border-rule last:border-b-0">
                <button
                  type="button"
                  onClick={() => handleTaskClick(task)}
                  className={`block w-full rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-paper-muted/60 hover:text-ink ${getTaskStatusStyle(
                    task.status
                  )}`}
                >
                  <div className="w-full min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 break-words font-medium">{task.title}</span>
                      {task.order ? (
                        <span className="shrink-0 font-sans text-[11px] tabular-nums text-ink-muted">
                          #{task.order}
                        </span>
                      ) : null}
                    </div>
                    {task.description ? (
                      <p className="break-words text-xs leading-5 text-ink-muted">{task.description}</p>
                    ) : null}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">暂无任务</p>
        )}
      </div>
    </div>
  );
}
