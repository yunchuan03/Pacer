import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { format } from 'date-fns';
import { getDeviceEndpoints, setDeviceEndpoints } from '@/services/deviceEndpoints';
import { createDeviceRequest } from './localApi';
import {
  clearBinding, getBinding, getDeviceConflicts, mergeSyncResponse, resolveDeviceConflict,
  saveBinding, startDeviceSync, triggerDeviceSyncNow,
} from './deviceSync';
import { emptyWorkspace, exportSavedWorkspace, importSavedWorkspace, transactWorkspace } from './workspace';

const resetWorkspace = () => transactWorkspace(
  (db) => Object.assign(db, emptyWorkspace()),
  { write: true, trackChanges: false },
);

beforeEach(resetWorkspace);

function seedPendingRows(table, rows) {
  return transactWorkspace((db, recordChange) => {
    db[table] = rows;
    for (const row of rows) recordChange(table, row.id, row);
  }, { write: true });
}

it('creates, schedules and completes tasks and stores only captured inspirations', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));
  const submit = async (path, body, params) => {
    const result = await api(path, { method: 'POST', body: JSON.stringify(body), params });
    expect(result.error).toBeNull();
    return result.data;
  };
  const project = await submit('/projects', { name: '整理资料', status: 'in_progress' });
  const task = await submit('/tasks', { project_id: project.id, title: '列提纲', estimated_hours: 1 });
  await submit('/habits', { name: '阅读', start_time: '09:00', end_time: '09:30', repeat_days: ['Tue'] });
  const day = '2026-12-01';
  const schedule = await submit('/schedules/daily', {}, { schedule_date: day });
  expect(schedule.events.map(({ title }) => title)).toEqual(['阅读', '列提纲']);
  expect(new Date(schedule.events[1].start_time).getMinutes()).toBe(30);
  const timed = await submit(`/schedules/tasks/${task.id}/timers`, {}, { action: 'start', source_type: 'task' });
  expect(timed.actual_start_time).toBeTruthy();
  await submit(`/schedules/tasks/${task.id}/timers`, {}, { action: 'stop', source_type: 'task' });
  expect((await api(`/projects/${project.id}`)).data.progress).toBe(100);
  expect((await api('/inspirations')).data.items).toEqual([]);
  await submit('/inspirations', { content: '记录原话\n保留换行' });
  expect((await api('/inspirations')).data.items[0].content).toBe('记录原话\n保留换行');
});

it('keeps a booked mobile task on its planned day and targets the selected event when timing', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));
  const write = (path, body, params) => api(path, { method: 'POST', body: JSON.stringify(body), params });
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = format(tomorrow, 'yyyy-MM-dd');
  const current = format(new Date(), 'yyyy-MM-dd');
  const { data: project } = await write('/projects', { name: '报告' });
  const { data: parent } = await write('/tasks', { project_id: project.id, title: '写稿' });
  const { data: child } = await write('/subtasks', { task_id: parent.id, title: '整理素材' });
  const fields = { title: child.title, source_type: 'subtask', source_id: child.id };
  const { data: original } = await write('/schedules/events', {
    ...fields, start_time: `${date}T17:30:00`, end_time: `${date}T18:00:00`,
  });
  expect((await write('/schedules/daily', {}, { schedule_date: current, force_workday: true })).data.events).toEqual([]);
  const duplicate = { ...fields, start_time: `${current}T14:00:00`, end_time: `${current}T14:30:00` };
  expect((await write('/schedules/events', duplicate)).error).toMatch(/已安排/);
  const { data: tasks } = await api(`/projects/${project.id}/tasks`);
  expect(tasks[0].subtasks[0].next_schedule).toMatchObject({ id: original.id, start_time: `${date}T17:30:00` });

  workspace.events.push({ ...duplicate, id: 80, status: 'pending' });
  const timer = `/schedules/tasks/${child.id}/timers`;
  const params = { source_type: 'subtask', event_id: 80 };
  expect((await write(timer, {}, { ...params, action: 'start' })).data.id).toBe(80);
  expect((await api(`/schedules/events/${original.id}`)).data.status).toBe('pending');
  expect((await write(timer, {}, { ...params, action: 'stop' })).data.event_status).toBe('completed');
  expect((await api(`/projects/${project.id}`)).data.progress).toBe(100);
});

it('records early and late device work, leaves a task open between segments and reuses a continuation', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const workspace = emptyWorkspace();
    const api = createDeviceRequest(async (operation) => operation(workspace));
    const submit = async (path, body, params) => {
      const result = await api(path, { method: 'POST', body: JSON.stringify(body), params });
      expect(result.error).toBeNull();
      return result.data;
    };
    const day = '2026-12-07';
    const clock = (time) => vi.setSystemTime(new Date(`${day}T${time}:00`));
    clock('09:00');
    const project = await submit('/projects', { name: '报告' });
    const task = await submit('/tasks', { project_id: project.id, title: '写初稿' });
    const first = await submit('/schedules/events', {
      title: task.title, source_type: 'task', source_id: task.id,
      start_time: `${day}T09:00:00`, end_time: `${day}T09:50:00`,
    });
    const meeting = await submit('/schedules/events', { title: '会议', start_time: `${day}T10:40:00`, end_time: `${day}T11:30:00` });
    const timer = (eventId, action, at) => {
      clock(at);
      return submit(`/schedules/tasks/${task.id}/timers`, {}, { event_id: eventId, action, source_type: 'task' });
    };
    await timer(first.id, 'start', '09:00');
    await timer(first.id, 'pause', '09:20');
    await timer(first.id, 'start', '09:40');
    const ended = await timer(first.id, 'finish_segment', '10:30');
    expect(ended.work_log).toMatchObject({ planned_seconds: 3000, elapsed_seconds: 4200, completion: 'segment' });
    expect((await api(`/tasks/${task.id}`)).data.status).toBe('in_progress');
    const continueFrom = `/schedules/events/${first.id}/continue`;
    const second = await submit(continueFrom, { not_before: `${day}T10:30:00` });
    expect(second.start_time).toBe(`${day}T11:45:00`);
    expect((await submit(continueFrom, { not_before: `${day}T10:31:00` })).id).toBe(second.id);
    expect((await api(`/schedules/events/${meeting.id}`)).data).toEqual(meeting);
    await timer(second.id, 'start', '11:45');
    const finished = await timer(second.id, 'stop', '11:55');
    expect(finished.work_log).toMatchObject({ planned_seconds: 900, elapsed_seconds: 600, completion: 'task' });
    expect((await api(`/tasks/${task.id}`)).data.status).toBe('completed');
  } finally {
    vi.useRealTimers();
  }
});

it('keeps newer device edits and alerts on a conflicting server edit', () => {
  const workspace = emptyWorkspace();
  workspace.projects = [{ id: 1, name: '新本机修改' }];
  workspace.pending['projects/1'] = { table: 'projects', id: 1, value: workspace.projects[0], mutation: 5 };
  const sent = [{ table: 'projects', id: 1, mutation: 4 }];
  const records = { projects: [{ value: { id: 1, name: '已同步上一版' }, version: 'v2' }] };

  mergeSyncResponse(workspace, sent, { accepted: ['projects/1'], conflicts: [], records });
  expect(workspace.pending['projects/1'].version).toBe('v2');
  expect(workspace.projects[0].name).toBe('新本机修改');

  mergeSyncResponse(workspace, [workspace.pending['projects/1']], { accepted: [], conflicts: ['projects/1'], records });
  expect(workspace.conflicts).toEqual(['projects/1']);
  expect(workspace.projects[0].name).toBe('新本机修改');
});

it('commits cascade deletions with their sync tombstones and revision', async () => {
  await transactWorkspace((db) => {
    db.projects = [{ id: 1, name: '删除项目' }, { id: 2, name: '保留项目' }];
    db.phases = [{ id: 3, project_id: 1 }];
    db.tasks = [{ id: 4, project_id: 1 }, { id: 5, project_id: 2 }];
    db.subtasks = [{ id: 6, task_id: 4 }, { id: 7, task_id: 5 }];
    db.events = [{ id: 8, source_type: 'task', source_id: 4 }, { id: 9, source_type: 'subtask', source_id: 6 }];
    db.versions = { 'tasks/4': 'v4' };
  }, { write: true, trackChanges: false });
  const api = createDeviceRequest();
  const before = (await api('/sync/summary')).data.revision;
  expect((await api('/projects/1', { method: 'DELETE' })).error).toBeNull();
  const workspace = await transactWorkspace((db) => db);
  expect(workspace.projects.map(({ id }) => id)).toEqual([2]);
  expect(workspace.tasks.map(({ id }) => id)).toEqual([5]);
  expect(workspace.subtasks.map(({ id }) => id)).toEqual([7]);
  expect(workspace.phases).toEqual([]);
  expect(workspace.events).toEqual([]);
  expect(Object.keys(workspace.pending).sort()).toEqual([
    'events/8', 'events/9', 'phases/3', 'projects/1', 'subtasks/6', 'tasks/4',
  ]);
  expect(Object.values(workspace.pending).every(({ value, mutation }) =>
    value === null && mutation === workspace.revision
  )).toBe(true);
  expect(workspace.pending['tasks/4'].version).toBe('v4');
  expect((await api('/sync/summary')).data.revision).toBe(String(Number(before) + 1));
  expect((await api('/projects/1', { method: 'DELETE' })).error).toBeTruthy();
  expect((await api('/sync/summary')).data.revision).toBe(String(workspace.revision));
});

it('exports every saved table and restores the JSON in an empty IndexedDB workspace', async () => {
  const records = {
    projects: [{ id: 3, name: '离线项目' }],
    phases: [{ id: 4, project_id: 3, title: '启动阶段' }],
    tasks: [{ id: 5, project_id: 3, phase_id: 4, title: '离线任务', launch_link: { url: 'https://example.com' } }],
    subtasks: [{ id: 6, task_id: 5, title: '检查资料' }],
    events: [{ id: 7, title: '离线日程', source_id: 5, source_type: 'task', start_time: '2026-12-02T09:00:00.000Z' }],
    habits: [{ id: 8, name: '阅读', repeat_days: ['Tue'] }],
    inspirations: [{ id: 9, content: '第一行\n第二行' }],
  };
  expect((await exportSavedWorkspace()).records.preferences).toEqual([]);
  await transactWorkspace((db) => Object.assign(db, records), { write: true, trackChanges: false });
  const api = createDeviceRequest();
  const { data: preferences } = await api('/user-preferences-v2', {
    method: 'PUT',
    body: JSON.stringify({ default_task_duration: 2 }),
  });
  expect(preferences).not.toHaveProperty('id');

  const snapshot = JSON.parse(JSON.stringify(await exportSavedWorkspace()));
  expect(snapshot.format).toBe('pathwise-saved-workspace-v1');
  expect(new Date(snapshot.exported_at).toISOString()).toBe(snapshot.exported_at);
  expect(snapshot.records).toEqual({ ...records, preferences: [{ ...preferences, id: 1 }] });
  await expect(importSavedWorkspace(snapshot)).rejects.toThrow('本机已有记录');

  await resetWorkspace();
  await importSavedWorkspace(snapshot);
  expect((await exportSavedWorkspace()).records).toEqual(snapshot.records);
  expect(await transactWorkspace((db) => Object.keys(db.pending))).toEqual([
    'projects/3', 'phases/4', 'tasks/5', 'subtasks/6', 'events/7', 'habits/8',
    'inspirations/9', 'preferences/1',
  ]);
});

it('clears the saved binding and active endpoints so another server can be bound', () => {
  const first = saveBinding({
    apiUrl: 'https://workspace.example.com/', assistantUrl: 'https://assistant.example.com', passcode: '  口令  ',
  });
  setDeviceEndpoints(first);
  try {
    expect(getBinding()).toEqual(first);
    expect(clearBinding()).toEqual({ device: true });
    expect(localStorage.getItem('pathwise-device-binding-v1')).toBeNull();
    expect(getBinding()).toEqual({ device: true });
    expect(getDeviceEndpoints()).toEqual({ device: true });
    expect(saveBinding({ apiUrl: 'https://other.example.com', passcode: '另一个口令' }).apiUrl)
      .toBe('https://other.example.com');
  } finally {
    clearBinding();
  }
});

it('describes local conflict records and resolves them to the selected versions', async () => {
  const project = { id: 1, name: '本机项目' };
  const inspiration = { id: 2, content: '本机灵感\n  后续记录' };
  await seedPendingRows('events', [{ id: 3, title: '本机日程' }]);
  await transactWorkspace((db, recordChange) => {
    db.projects = [project];
    db.inspirations = [inspiration];
    db.events = [];
    recordChange('projects', project.id, project);
    recordChange('inspirations', inspiration.id, inspiration);
    recordChange('events', 3, null);
  }, { write: true });
  const cloudEvent = { id: 3, title: '云端日程' };
  await transactWorkspace((db) => {
    mergeSyncResponse(db, Object.values(db.pending), {
      accepted: [],
      conflicts: ['projects/1', 'inspirations/2', 'events/3'],
      records: {
        projects: [{ value: { id: 1, name: '云端项目' }, version: '项目版本' }],
        events: [{ value: cloudEvent, version: '日程版本' }],
      },
    });
  }, { write: true, trackChanges: false });

  expect(await getDeviceConflicts()).toEqual([
    { key: 'projects/1', table: 'projects', tableLabel: '项目', id: 1, title: '本机项目', isDeleted: false, value: project },
    { key: 'inspirations/2', table: 'inspirations', tableLabel: '灵感', id: 2, title: '本机灵感 后续记录', isDeleted: false, value: inspiration },
    { key: 'events/3', table: 'events', tableLabel: '日程', id: 3, title: '云端日程', isDeleted: true, value: null },
  ]);
  const previousMutation = await transactWorkspace((db) => db.pending['projects/1'].mutation);
  await resolveDeviceConflict('projects/1', true);
  await resolveDeviceConflict('inspirations/2', false);
  await resolveDeviceConflict('events/3', false);

  const workspace = await transactWorkspace((db) => db);
  expect(workspace.pending).toEqual({
    'projects/1': expect.objectContaining({ version: '项目版本', value: project }),
  });
  expect(workspace.pending['projects/1'].mutation).toBeGreaterThan(previousMutation);
  expect(workspace.projects).toEqual([project]);
  expect(workspace.events).toEqual([cloudEvent]);
  expect(workspace.inspirations).toEqual([]);
  expect(workspace.conflictRecords).toEqual({});
  expect(await getDeviceConflicts()).toEqual([]);
});

it('queues a manual sync during an active request and holds unresolved changes for confirmation', async () => {
  await seedPendingRows('tasks', [{ id: 1, title: '本机任务' }]);
  await transactWorkspace((db) => { db.conflicts = ['tasks/1']; }, { write: true, trackChanges: false });
  const response = { ok: true, json: async () => ({ accepted: [], conflicts: [], records: {} }) };
  let respond;
  const fetch = vi.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }))
    .mockResolvedValue(response);
  vi.stubGlobal('fetch', fetch);
  const onStatus = vi.fn();
  const stop = startDeviceSync({ apiUrl: 'https://workspace.example.com', passcode: '访问口令' }, onStatus);
  try {
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    triggerDeviceSyncNow();
    expect(fetch).toHaveBeenCalledTimes(1);
    respond(response);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([
      { changes: [] }, { changes: [] },
    ]);
    expect(onStatus).toHaveBeenLastCalledWith('有修改待确认');
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});

it('keeps the revision stable when an idle sync returns the same remote data', async () => {
  const response = { accepted: [], conflicts: [], records: {
    projects: [{ value: { id: 1, name: '远端项目' }, version: 'v1' }],
  } };
  const fetch = vi.fn().mockImplementation(async () => ({ ok: true, json: async () => response }));
  vi.stubGlobal('fetch', fetch);
  const onStatus = vi.fn();
  const stop = startDeviceSync({ apiUrl: 'https://workspace.example.com', passcode: '访问口令' }, onStatus);
  const api = createDeviceRequest();
  try {
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('跨端已同步'));
    const firstRevision = (await api('/sync/summary')).data.revision;
    onStatus.mockClear();
    triggerDeviceSyncNow();
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('跨端已同步'));
    expect((await api('/sync/summary')).data.revision).toBe(firstRevision);

    response.records.projects = [];
    onStatus.mockClear();
    triggerDeviceSyncNow();
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('跨端已同步'));
    expect((await api('/sync/summary')).data.revision).toBe(String(Number(firstRevision) + 1));
    expect((await api('/projects')).data).toEqual([]);
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});

it.each(['task', 'subtask'])('pauses and resumes a linked %s timer in the local workspace', async (sourceType) => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));
  const project = (await api('/projects', {
    method: 'POST',
    body: JSON.stringify({ name: '复习计划' }),
  })).data;
  const task = (await api('/tasks', {
    method: 'POST',
    body: JSON.stringify({ project_id: project.id, title: '复习' }),
  })).data;
  const source = sourceType === 'task' ? task : (await api('/subtasks', {
    method: 'POST',
    body: JSON.stringify({ task_id: task.id, title: '整理笔记' }),
  })).data;
  const event = (await api('/schedules/events', {
    method: 'POST',
    body: JSON.stringify({
      title: source.title,
      source_id: source.id,
      source_type: sourceType,
      start_time: '2026-12-02T09:00:00',
      end_time: '2026-12-02T10:00:00',
    }),
  })).data;
  const timer = (action) => api(`/schedules/tasks/${source.id}/timers`, {
    method: 'POST',
    params: { action, source_type: sourceType },
  });

  const started = await timer('start');
  expect(started.data.event_status).toBe('in_progress');
  const originalStart = '2026-12-02T09:05:00.000Z';
  const storedEvent = workspace.events.find(({ id }) => id === event.id);
  storedEvent.actual_start_time = originalStart;
  storedEvent.actual_end_time = '2026-12-02T09:10:00.000Z';

  const paused = await timer('pause');
  expect(paused.error).toBeNull();
  expect(paused.data).toMatchObject({
    event_status: 'pending',
    actual_start_time: originalStart,
    actual_end_time: null,
  });
  expect(workspace.events.find(({ id }) => id === event.id)).toMatchObject({
    status: 'pending',
    actual_end_time: null,
  });
  expect((await api(`/${sourceType}s/${source.id}`)).data.status).toBe('pending');

  const resumed = await timer('start');
  expect(resumed.data).toMatchObject({
    event_status: 'in_progress',
    actual_start_time: originalStart,
    actual_end_time: null,
  });
});

it('excludes archived projects from unscheduled tasks and cleans events on project delete', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));

  const { data: project } = await api('/projects', {
    method: 'POST',
    body: JSON.stringify({ name: '归档测试项目', status: 'in_progress' }),
  });
  const { data: task } = await api('/tasks', {
    method: 'POST',
    body: JSON.stringify({ project_id: project.id, title: '测试任务', estimated_hours: 1 }),
  });

  expect((await api('/schedules/tasks/unscheduled')).data.map((t) => t.id)).toContain(task.id);

  await api(`/projects/${project.id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'archived' }),
  });
  expect((await api('/schedules/tasks/unscheduled')).data).toEqual([]);

  await api(`/projects/${project.id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'in_progress' }),
  });
  await api('/schedules/events', {
    method: 'POST',
    body: JSON.stringify({
      title: '测试任务',
      source_id: task.id,
      source_type: 'task',
      start_time: '2026-12-02T09:00:00.000Z',
      end_time: '2026-12-02T10:00:00.000Z',
    }),
  });
  expect(workspace.events).toHaveLength(1);

  await api(`/projects/${project.id}`, { method: 'DELETE' });
  expect(workspace.projects).toHaveLength(0);
  expect(workspace.events).toHaveLength(0);
});

it('creates manual phases in local workspace with auto-incremented order', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));

  const { data: project } = await api('/projects', {
    method: 'POST',
    body: JSON.stringify({ name: '阶段本机测试', status: 'in_progress' }),
  });

  const first = await api(`/projects/${project.id}/phases`, {
    method: 'POST',
    body: JSON.stringify({ title: '阶段一：调研', deliverable: '调研结论', estimated_hours: 4 }),
  });
  expect(first.error).toBeNull();
  expect(first.data.phase.order).toBe(1);

  const second = await api(`/projects/${project.id}/phases`, {
    method: 'POST',
    body: JSON.stringify({ title: '阶段二：实现', estimated_hours: 8 }),
  });
  expect(second.error).toBeNull();
  expect(second.data.phase.order).toBe(2);
  expect(second.data.project.phases).toHaveLength(2);
});

it('re-surfaces overdue tasks, fits long tasks into available slots, and attaches project_name', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));

  // 默认状态应为 in_progress
  const { data: project } = await api('/projects', {
    method: 'POST',
    body: JSON.stringify({ name: '长任务项目' }),
  });
  expect(project.status).toBe('in_progress');

  const { data: task } = await api('/tasks', {
    method: 'POST',
    body: JSON.stringify({ project_id: project.id, title: '深度实现 3.5 小时任务', estimated_hours: 3.5 }),
  });

  // 写入一条过去日期未完成的事件，任务应自动回流且标记 is_overdue_scheduled
  await api('/schedules/events', {
    method: 'POST',
    body: JSON.stringify({
      title: task.title,
      source_id: task.id,
      source_type: 'task',
      start_time: '2020-01-01T09:00:00.000Z',
      end_time: '2020-01-01T10:00:00.000Z',
    }),
  });

  const unscheduled = (await api('/schedules/tasks/unscheduled')).data;
  expect(unscheduled).toHaveLength(1);
  expect(unscheduled[0].project_name).toBe('长任务项目');
  expect(unscheduled[0].is_overdue_scheduled).toBe(true);

  // 配置 2.5 小时上午时段，3.5 小时任务不应被静默跳过，而是按 2.5 小时弹性切入
  await api('/user-preferences-v2', {
    method: 'PUT',
    body: JSON.stringify({
      daily_preferences: [
        { day_of_week: 3, is_workday: true, max_daily_hours: 4, work_slots: [{ start_time: '09:00', end_time: '11:30' }], break_slots: [] },
      ],
    }),
  });
  const generated = (await api('/schedules/daily', {
    method: 'POST',
    body: JSON.stringify({}),
    params: { schedule_date: '2026-12-02', force_workday: 'true' },
  })).data;
  expect(generated.events).toHaveLength(1);
  expect(generated.events[0].project_name).toBe('长任务项目');
});
