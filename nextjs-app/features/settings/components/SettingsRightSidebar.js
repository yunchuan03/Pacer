'use client';

import HabitList from './HabitList';
import SettingsContextPanel from './SettingsContextPanel';

export default function SettingsRightSidebar({
  activeView,
  habits,
  removeHabit,
  updateHabit,
  isLoading,
  error,
}) {
  if (activeView === 'habits') {
    return (
      <div className="space-y-8">
        <SettingsContextPanel activeView={activeView} />
        <HabitList
          habits={habits}
          onRemoveHabit={removeHabit}
          onUpdateHabit={updateHabit}
          isLoading={isLoading}
          error={error}
        />
      </div>
    );
  }

  return (
    <SettingsContextPanel
      activeView={activeView}
      extra={
        activeView === 'preferences' ? (
          <p className="text-sm leading-6 text-ink-body">修改后自动保存。</p>
        ) : activeView === 'persona' ? (
          <p className="text-sm leading-6 text-ink-body">对话时自动记忆，随时可改。</p>
        ) : activeView === 'prompt-config' ? (
          <p className="text-sm leading-6 text-ink-body">只调整助手风格，输出规则由系统固定维护。</p>
        ) : (
          <p className="text-sm leading-6 text-ink-body">配置变更后可立即测试连接。</p>
        )
      }
    />
  );
}
