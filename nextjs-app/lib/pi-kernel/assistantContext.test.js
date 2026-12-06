import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  assistantContextBridge,
  fetchDaySchedule,
  fetchProjectDetail,
  fetchProjectOverview,
  fetchProjectTasks,
  fetchScheduleOverview,
  formatDaySchedule,
  formatProjectDetail,
  formatProjectOverview,
  formatProjectTasks,
  formatScheduleOverview,
} from './assistantContextBridge.js';

describe('assistantContextBridge 细粒度查询', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('5 个查询函数都已导出', () => {
    for (const fn of [
      fetchProjectOverview,
      fetchProjectDetail,
      fetchProjectTasks,
      fetchScheduleOverview,
      fetchDaySchedule,
    ]) {
      expect(typeof fn).toBe('function');
    }
    expect(Object.keys(assistantContextBridge)).toHaveLength(5);
  });

  it('每个查询打到自己专属的端点，且都带 X-User-Id', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    await fetchProjectOverview(3, {}, { fetchImpl: fetchMock });
    await fetchProjectDetail(3, 7, {}, { fetchImpl: fetchMock });
    await fetchProjectTasks(3, 7, {}, { fetchImpl: fetchMock });
    await fetchScheduleOverview(3, {}, { fetchImpl: fetchMock });
    await fetchDaySchedule(3, {}, { fetchImpl: fetchMock });

    const urls = fetchMock.mock.calls.map(([url]) => url);
    // 无参数时不应拼出多余的 '?'
    expect(urls[0]).toMatch(/\/assistant\/projects$/);
    expect(urls[1]).toMatch(/\/assistant\/projects\/7$/);
    expect(urls[2]).toMatch(/\/assistant\/projects\/7\/tasks$/);
    expect(urls[3]).toMatch(/\/assistant\/schedule\/overview$/);
    expect(urls[4]).toMatch(/\/assistant\/schedule\/day$/);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.headers['X-User-Id']).toBe('3');
    }
  });

  it('缺 projectId 时不发请求，直接返回 null', async () => {
    const fetchMock = vi.fn();
    await expect(fetchProjectDetail(1, 0, {}, { fetchImpl: fetchMock })).resolves.toBeNull();
    await expect(fetchProjectTasks(1, null, {}, { fetchImpl: fetchMock })).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('后端异常或非 2xx 时静默降级为 null', async () => {
    const boom = vi.fn().mockRejectedValue(new Error('down'));
    await expect(fetchProjectOverview(1, {}, { fetchImpl: boom })).resolves.toBeNull();

    const notOk = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    await expect(fetchProjectOverview(1, {}, { fetchImpl: notOk })).resolves.toBeNull();
  });

  it('项目概览只输出 id/名称/状态/进度这类轻量信息', () => {
    const text = formatProjectOverview({
      projects: [{ id: 7, name: '知识库迁移', status: '进行中', progress: 40 }],
      has_more: true,
    });
    expect(text).toContain('#7');
    expect(text).toContain('知识库迁移');
    expect(text).toContain('进度 40%');
    expect(text).toContain('还有更多项目未列出');
  });

  it('项目详情带出阶段、剩余任务与待办示例', () => {
    const text = formatProjectDetail({
      id: 7,
      name: '知识库迁移',
      status: '进行中',
      priority: 'high',
      project_type: 'personal',
      total_tasks: 10,
      completed_tasks: 4,
      pending_tasks: 6,
      progress: 40,
      end_date: '2026-06-01',
      current_phase: '资料归整',
      description: '把零散笔记统一',
      pending_task_titles: ['导出旧笔记'],
    });
    expect(text).toContain('剩 6');
    expect(text).toContain('资料归整');
    expect(text).toContain('06-01');
    expect(text).toContain('导出旧笔记');
  });

  it('任务列表带阶段与预估工时', () => {
    const text = formatProjectTasks({
      project_name: '知识库迁移',
      tasks: [{ id: 11, title: '导出旧笔记', status: 'pending', phase_title: '资料归整', estimated_hours: 2 }],
    });
    expect(text).toContain('#11');
    expect(text).toContain('资料归整');
    expect(text).toContain('2h');
  });

  it('日程概览只给按天聚合结果，并标出空闲日', () => {
    const text = formatScheduleOverview({
      daily: [
        { date: '2026-05-02', event_count: 2, busy_hours: 3, titles: ['周会', '复盘'] },
        { date: '2026-05-03', event_count: 0, busy_hours: 0, titles: [] },
      ],
      busiest_date: '2026-05-02',
    });
    expect(text).toContain('05-02');
    expect(text).toContain('3h');
    expect(text).toContain('空闲');
    expect(text).toContain('最忙的一天');
  });

  it('单天日程只保留时分，不暴露完整 ISO 串', () => {
    const text = formatDaySchedule({
      date: '2026-05-02',
      busy_hours: 1,
      events: [
        {
          title: '牙医预约',
          start_time: '2026-05-02T15:00:00',
          end_time: '2026-05-02T16:00:00',
          status: '待进行',
        },
      ],
    });
    expect(text).toContain('15:00-16:00');
    expect(text).not.toContain('2026-05-02T15:00:00');
  });

  it('空数据给出明确文案而不是空字符串', () => {
    expect(formatProjectOverview({ projects: [] })).toContain('没有符合条件的项目');
    expect(formatProjectTasks({ tasks: [] })).toContain('没有符合条件的任务');
    expect(formatScheduleOverview({ daily: [] })).toContain('没有日程数据');
    expect(formatDaySchedule({ date: '2026-05-02', events: [] })).toContain('没有已排日程');
  });
});
