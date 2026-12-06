import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import DetailMainContent from './DetailMainContent';

vi.mock('./DetailOverview', () => ({
  default: function MockDetailOverview() {
    return <div>概览内容</div>;
  },
}));

vi.mock('./TaskList', () => ({
  default: function MockTaskList(props) {
    return <div>{props.onTaskDecompose ? '任务列表已接入拆分' : '任务列表内容'}</div>;
  },
}));

describe('DetailMainContent', () => {
  it('shows unified placeholder message for non-backend views', () => {
    render(
      <DetailMainContent
        activeView="文件"
        project={{ id: 1, name: '项目A', tasks: [] }}
        onTaskComplete={() => {}}
        onTaskUpdate={() => {}}
        onTaskDelete={() => {}}
        onTaskStatusChange={() => {}}
        refreshTasks={() => {}}
      />
    );

    expect(screen.getByText('相关文档')).toBeInTheDocument();
    expect(screen.getByText('该功能暂未开放。')).toBeInTheDocument();
  });

  it('passes decompose handler into task view', () => {
    render(
      <DetailMainContent
        activeView="任务"
        project={{ id: 1, name: '项目A', tasks: [] }}
        onTaskComplete={() => {}}
        onTaskUpdate={() => {}}
        onTaskDelete={() => {}}
        onTaskStatusChange={() => {}}
        onTaskDecompose={() => {}}
        refreshTasks={() => {}}
      />
    );

    expect(screen.getByText('任务列表已接入拆分')).toBeInTheDocument();
  });
});
