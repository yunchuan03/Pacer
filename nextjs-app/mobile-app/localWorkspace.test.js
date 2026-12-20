import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { format } from 'date-fns';
import { getDeviceEndpoints, setDeviceEndpoints } from '@/services/deviceEndpoints';
import { createDeviceRequest } from './localApi';
import { adjustedPlan, changeForToday } from '@/features/schedule-planning/utils/dayChange';
import { voluntaryStep } from '@/features/schedule-planning/utils/nextStep';
import {
  clearBinding, getBinding, getDeviceConflicts, mergeSyncResponse, resolveDeviceConflict,
  saveBinding, startDeviceSync, triggerDeviceSyncNow,
} from './deviceSync';
import { emptyWorkspace, exportSavedWorkspace, importSavedWorkspace, transactWorkspace, workspaceTables } from './workspace';

const emptyRecords = () => Object.fromEntries([...workspaceTables, 'preferences'].map((table) => [table, []]));

const resetWorkspace = () => transactWorkspace(
  (db) => Object.assign(db, emptyWorkspace()),
  { write: true, trackChanges: false },
);

beforeEach(resetWorkspace);

it('starts a linked subtask after hours offline, records progress and leaves tomorrow intact', async () => {
  const api = createDeviceRequest();
  const day = '2026-12-14';
  const now = new Date(day + 'T20:07:00');
  const inspect = async () => (await api('/schedules/planning', { params: { from_date: day } })).data;
  const launch = { url: 'https://example.com/draft' };
  const tomorrow = { id: 14, title: '明天交稿', status: 'pending', source_type: 'task', source_id: 12,
    start_time: '2026-12-15T09:00:00', end_time: '2026-12-15T09:30:00', is_flexible: false };
  await transactWorkspace((db) => {
    db.projects.push({ id: 3, name: '写作', status: 'in_progress' });
    db.tasks.push({ id: 11, project_id: 3, title: '校对', launch_link: launch, status: 'pending' },
      { id: 12, project_id: 3, title: '明天交稿', status: 'pending' });
    db.subtasks.push({ id: 13, task_id: 11, title: '读摘要', estimated_hours: 1, status: 'pending' });
    db.events.push(tomorrow);
  }, { write: true, trackChanges: false });
  const before = await inspect();
  const offer = voluntaryStep(adjustedPlan(before, now, now));
  expect(offer.task.launch_link).toEqual(launch);
  expect(offer.one).toMatchObject({ key: 'subtask:13', from: +now, minutes: 30 });
  const change = changeForToday(before, now, null, null, { type: 'single', offer: offer.one });
  expect(adjustedPlan(before, now, now, null, change).days[0].blocks).toHaveLength(1);
  expect((await inspect()).events).toEqual([tomorrow]);
  const saved = await api('/schedules/progress', { method: 'POST', body: JSON.stringify({
    action: 'remaining', source_type: 'subtask', source_id: 13, remaining_minutes: 25,
    start_time: day + 'T20:07:00', end_time: day + 'T20:37:00',
  }) });
  expect(saved.error).toBeNull();
  const after = await inspect();
  expect(after.tasks.find((task) => task.id === 13).remaining_minutes).toBe(25);
  expect(after.events).toEqual([tomorrow]);
  expect(after.daily_preferences).toEqual(before.daily_preferences);
});

it('lets a weekend step complete locally without generating a workday or changing the template', async () => {
  const api = createDeviceRequest();
  const day = '2026-12-20';
  const now = new Date(day + 'T09:00:00');
  const inspect = async () => (await api('/schedules/planning', { params: { from_date: day } })).data;
  await transactWorkspace((db) => {
    db.projects.push({ id: 3, name: '写作', status: 'in_progress' });
    db.tasks.push(...[11, 12].map((id) => ({ id, project_id: 3, title: '校对第' + id + '章', estimated_hours: 0.5, status: 'pending' })));
  }, { write: true, trackChanges: false });
  const before = await inspect();
  const change = changeForToday(before, now, null, null, { type: 'single' });
  const today = (source) => adjustedPlan(source, now, now, null, change).days[0];
  const [block] = today(before).blocks;
  expect((await inspect()).events).toEqual([]);
  const saved = await api('/schedules/progress', { method: 'POST', body: JSON.stringify({
    action: 'complete', source_type: 'task', source_id: block.task.id,
    start_time: day + 'T09:00:00', end_time: day + 'T09:30:00',
  }) });
  expect(saved.error).toBeNull();
  const after = await inspect();
  expect(after.tasks).toHaveLength(1);
  expect(today(after).blocks).toHaveLength(0);
  expect(after.daily_preferences).toEqual(before.daily_preferences);
  expect(after.events.map((row) => row.status)).toEqual(['completed']);
});

it('rechecks a temporary absence when confirming a block and rejects time outside the regular day', async () => {
  const api = createDeviceRequest();
  const day = '2026-12-14';
  const now = new Date(day + 'T09:00:00');
  await transactWorkspace((db) => {
    db.projects.push({ id: 3, name: '写作', status: 'in_progress', end_date: day });
    db.tasks.push({ id: 11, project_id: 3, title: '校对', estimated_hours: 1, status: 'pending' });
  }, { write: true, trackChanges: false });
  const input = (await api('/schedules/planning', { params: { from_date: day } })).data;
  const change = changeForToday(input, now, null, null, { type: 'away', period: '上午' });
  const fix = (start, end, today_change) => api('/schedules/placements', { method: 'POST', body: JSON.stringify({
    schedule_date: day, not_before: day + 'T09:00:00', today_change,
    blocks: [{ source_id: 11, source_type: 'task', start_time: day + 'T' + start, end_time: day + 'T' + end }],
  }) });
  expect((await fix('09:00:00', '10:00:00', change)).error).toBeTruthy();
  expect((await fix('19:00:00', '20:00:00', { window: [+new Date(day + 'T19:00:00'), +new Date(day + 'T20:00:00')] })).error).toBeTruthy();
  expect((await fix('14:00:00', '15:00:00', change)).error).toBeNull();
});

it('replans from explicit remaining work offline and fixes the first segment atomically without changing the weekly template', async () => {
  const api = createDeviceRequest();
  const day = '2026-12-14';
  const send = (url, method, body) => api(url, { method, body: JSON.stringify(body) });
  const inspect = () => api('/schedules/planning', { params: { from_date: day } });
  await transactWorkspace((db) => {
    db.projects.push({ id: 5, name: '报告', status: 'in_progress', end_date: day });
    db.tasks.push({ id: 10, project_id: 5, title: '整理提纲', estimated_hours: 2, remaining_minutes: 60, status: 'pending' });
    db.events.push({
      id: 99, title: '准备材料', source_type: 'task', source_id: 10, status: 'completed',
      start_time: '2026-12-12T14:00:00', end_time: '2026-12-12T16:00:00',
      work_log: { completion: 'segment', elapsed_seconds: 3600, planned_seconds: 7200 },
    });
  }, { write: true, trackChanges: false });
  const target = '/schedules/capacity/' + day;
  const budget = { start_time: '19:30', end_time: '21:30', max_daily_hours: 1.5 };
  const result = await send(target, 'PUT', { budget });
  expect(result.data.date_overrides[day]).toEqual(budget);
  expect(result.data.work_slots[0].start_time).toBe('09:00');
  expect((await inspect()).data.tasks[0].previous_seconds).toBe(3600);
  const block = { source_id: 10, source_type: 'task', start_time: day + 'T19:30:00', end_time: day + 'T20:30:00' };
  const fix = (...blocks) => send('/schedules/placements', 'POST', {
    schedule_date: day, not_before: day + 'T10:00:00', blocks, include_habits: true,
  });
  expect((await fix(block, block)).error).toBeTruthy();
  expect((await inspect()).data.events).toEqual([]);
  expect((await fix(block)).data.events[0]).toMatchObject({ ...block, title: '整理提纲', is_flexible: false });
  expect((await fix(block)).error).toBeTruthy();
  expect((await send(target, 'PUT', { budget: null })).data.date_overrides).toEqual({});
  expect((await inspect()).data.events).toHaveLength(1);
  const fixed = (await inspect()).data.events[0];
  expect((await api('/schedules/events/' + fixed.id, { method: 'DELETE', params: { only_unstarted: true } })).error).toBeFalsy();
  const after = (await inspect()).data;
  expect(after.events).toHaveLength(0);
  expect(after.tasks[0].previous_seconds).toBe(3600);
});

it('validates offline placements against the concrete tasks and minutes selected for today', async () => {
  const api = createDeviceRequest();
  const day = '2026-12-14';
  await transactWorkspace((db) => {
    db.projects.push({ id: 5, name: '报告', status: 'in_progress', end_date: day });
    db.tasks.push(
      { id: 10, project_id: 5, title: '整理提纲', estimated_hours: 2, status: 'pending' },
      { id: 11, project_id: 5, title: '校对图表', estimated_hours: 2, status: 'pending' },
    );
  }, { write: true, trackChanges: false });
  const block = { source_id: 11, source_type: 'task', start_time: day + 'T09:00:00', end_time: day + 'T09:45:00' };
  const fix = (today_tasks) => api('/schedules/placements', { method: 'POST', body: JSON.stringify({
    schedule_date: day, not_before: day + 'T09:00:00', blocks: [block], today_tasks,
  }) });
  expect((await fix([])).error).toBeTruthy();
  expect((await fix([{ key: 'task:11', minutes: 30 }])).error).toBeTruthy();
  const result = await fix([{ key: 'task:11', minutes: 45 }]);
  expect(result.data.events).toMatchObject([{ ...block, title: '校对图表', is_flexible: false }]);
});

it('uses project milestones and rechecks the selected destination when fixing a route offline', async () => {
  const api = createDeviceRequest();
  const day = '2026-12-23';
  await transactWorkspace((db) => {
    db.projects.push({ id: 5, name: '报告', status: 'in_progress', end_date: '2026-12-25' });
    db.phases.push(
      { id: 1, project_id: 5, title: '大纲', deliverable: '可讨论的提纲', is_expanded: true, order: 1 },
      { id: 2, project_id: 5, title: '定稿', is_expanded: false, order: 2 },
    );
    db.tasks.push({ id: 10, project_id: 5, phase_id: 1, title: '整理提纲', estimated_hours: 6, status: 'pending' });
  }, { write: true, trackChanges: false });
  const snapshot = await api('/schedules/planning', { params: { from_date: day } });
  expect(snapshot.data.tasks[0]).toMatchObject({
    phase_id: 1, phase_order: 1, phase_title: '大纲', phase_deliverable: '可讨论的提纲', project_has_outline: true,
  });
  const block = { source_id: 10, source_type: 'task', start_time: day + 'T09:00:00', end_time: day + 'T12:00:00' };
  const fix = (phaseId) => api('/schedules/placements', { method: 'POST', body: JSON.stringify({
    schedule_date: day, not_before: day + 'T09:00:00', blocks: [block], today_route: { kind: 'goal', ids: [5], phaseId },
  }) });
  expect((await fix(2)).error).toBeTruthy();
  expect((await fix(1)).data.events).toMatchObject([{ ...block, title: '整理提纲', is_flexible: false }]);
});

it('edits and deletes fragments offline with version checks and a queued deletion', async () => {
  const api = createDeviceRequest();
  const row = { id: 37, content: '第一版', summary: '读书', tags: ['阅读'], updated_at: '2026-12-03T00:00:00' };
  const key = 'inspirations/37';
  const records = emptyRecords();
  records.inspirations.push({ value: row, version: 'v1' });
  await transactWorkspace((db) => mergeSyncResponse(db, [], { records, conflicts: [], accepted: [] }),
    { write: true, trackChanges: false });
  const patch = (changes) => api('/inspirations/37', {
    method: 'PATCH', params: { expected_updated_at: row.updated_at }, body: JSON.stringify(changes),
  });
  for (const invalid of [{ content: '  ' }, { content: 'x'.repeat(4001) }, { summary: '' }, { user_id: 3 }]) {
    expect((await patch(invalid)).error).toBeTruthy();
  }
  const edited = await patch({ content: '  第二版\n下一行 ' });
  expect(edited.data).toMatchObject({ content: '第二版\n下一行', summary: '读书', tags: ['阅读'] });
  expect((await patch({ content: '其他修改' })).error).toMatch(/已在其他地方修改/);
  expect((await api('/inspirations/37', {
    method: 'DELETE', params: { expected_updated_at: row.updated_at },
  })).error).toMatch(/已在其他地方修改/);
  expect((await api('/inspirations?status=organized&query=第二版')).data.items).toEqual([edited.data]);
  const op = await transactWorkspace((db) => db.pending[key]);
  expect(op).toMatchObject({ version: 'v1', value: edited.data });
  const result = await api('/inspirations/37', {
    method: 'DELETE', params: { expected_updated_at: edited.data.updated_at },
  });
  expect(result).toEqual({ data: null, error: null });
  expect((await api('/inspirations?status=all')).data.items).toEqual([]);
  expect(await transactWorkspace((db) => db.pending[key])).toMatchObject({ version: 'v1', value: null });
  // An acknowledgement for the in-flight edit must not resurrect the deleted row.
  records.inspirations = [{ value: edited.data, version: 'v2' }];
  await transactWorkspace((db) => mergeSyncResponse(db, [op], { records, conflicts: [], accepted: [key] }),
    { write: true, trackChanges: false });
  expect(await transactWorkspace((db) => db.pending[key])).toMatchObject({ version: 'v2', value: null });
  expect((await exportSavedWorkspace()).records.inspirations).toEqual([]);
});

function seedPendingRows(table, rows) {
  return transactWorkspace((db, recordChange) => {
    db[table] = rows;
    for (const row of rows) recordChange(table, row.id, row);
  }, { write: true });
}

it('fills only remaining gaps offline, respecting breaks, daily limits and existing plans', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));
  const day = '2030-01-01';
  const at = (clock) => `${day}T${clock}:00`;
  workspace.projects.push({ id: 1, name: '资料', status: 'in_progress' });
  workspace.tasks.push(
    { id: 1, project_id: 1, title: '长任务', status: 'pending', estimated_hours: 4 },
    { id: 2, project_id: 1, title: '小任务', status: 'pending', estimated_hours: 0.5 },
  );
  workspace.preferences = { daily_preferences: [{
    day_of_week: 2, is_workday: true, max_daily_hours: 1,
    work_slots: [{ start_time: '09:00', end_time: '18:00' }],
    break_slots: [{ start_time: '15:30', end_time: '17:30' }],
  }] };
  workspace.habits.push({ id: 1, name: '晨读', repeat_days: ['Tue'], start_time: '09:00', end_time: '10:00' });
  workspace.events.push({ id: 3, title: '会议', status: 'pending', start_time: at('15:00'), end_time: at('15:30') });
  const generate = () => api('/schedules/daily', { method: 'POST', params: { schedule_date: day, not_before: at('14:00') } });
  const result = await generate();
  expect(result.data.events.map((event) => event.title)).toEqual(['长任务', '会议']);
  expect(result.data.events[0]).toMatchObject({ start_time: at('14:00'), end_time: at('15:00') });
  expect(result.data.scheduling_summary.unscheduled[0]).toMatchObject({ title: '小任务', reason: '剩余工作时间不足' });
  expect((await generate()).data.scheduling_summary.scheduled_count).toBe(0);
});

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
  await submit('/schedules/progress', { action: 'complete', source_type: 'task', source_id: task.id, event_id: schedule.events[1].id });
  expect(workspace.events[1]).toMatchObject({ status: 'completed', actual_start_time: null, actual_end_time: null });
  expect((await api(`/projects/${project.id}`)).data.progress).toBe(100);
  expect((await api('/inspirations')).data.items).toEqual([]);
  await submit('/inspirations', { content: '记录原话\n保留换行' });
  expect((await api('/inspirations')).data.items[0].content).toBe('记录原话\n保留换行');
});

it('keeps a booked mobile task on its planned day and targets the selected event when completing', async () => {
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
  const params = { action: 'complete', source_type: 'subtask', source_id: child.id, event_id: 80 };
  expect((await write('/schedules/progress', { ...params, source_id: child.id + 1 })).error).toBeTruthy();
  expect((await api(`/schedules/events/${original.id}`)).data.status).toBe('pending');
  expect((await write('/schedules/progress', params)).data.event_id).toBe(80);
  expect((await api(`/schedules/events/${original.id}`)).data.status).toBe('completed');
  expect((await api(`/projects/${project.id}`)).data.progress).toBe(100);
});

it('deduplicates notes and rejects a stale or occupied move offline', async () => {
  const workspace = emptyWorkspace();
  const api = createDeviceRequest(async (operation) => operation(workspace));
  const note = { title: '交样稿', source_type: 'custom', start_time: '2027-05-05T15:00:00', end_time: '2027-05-05T15:30:00' };
  const create = (headers) => api('/schedules/events', { method: 'POST', headers, body: JSON.stringify(note) });
  const key = { 'Idempotency-Key': 'inspiration:42' };
  const { data } = await create(key);
  expect((await create(key)).data.id).toEqual(data.id);
  expect(workspace.events).toHaveLength(1);
  const move = (from, to, start_time, end_time) => api('/schedules/events/' + data.id, {
    method: 'PUT', body: JSON.stringify({ expected_start_time: from, expected_end_time: to, start_time, end_time }),
  });
  const later = '2027-05-05T16:00:00';
  expect((await move(note.start_time, note.end_time, note.end_time, later)).error).toBeNull();
  expect((await move(note.start_time, note.end_time, note.end_time, later)).error).toMatch(/变化/);
  await create();
  expect((await move(note.end_time, later, note.start_time, note.end_time)).error).toMatch(/占用/);
  expect((await create(key)).data.start_time).toEqual(note.end_time);
});

it('keeps archived work, explicitly revises remaining work, and completes a proposal offline', async () => {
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
    const source = { source_type: 'task', source_id: task.id };
    const event = workspace.events.find((item) => item.id === first.id);
    event.work_log = { elapsed_seconds: 120, resumed_at: '2020-01-01T09:00:00Z', planned_seconds: 3000 };
    event.status = 'in_progress';
    await submit('/schedules/progress', { ...source, event_id: first.id, action: 'remaining', remaining_minutes: 40 });
    expect(event.work_log).toMatchObject({ completion: 'segment', elapsed_seconds: 120, resumed_at: null });
    const inspect = () => api('/schedules/planning', { params: { from_date: day } });
    expect((await inspect()).data.tasks[0]).toMatchObject({ estimated_hours: 1, remaining_minutes: 40 });
    const suggestion = { ...source, start_time: day + 'T10:00:00', end_time: day + 'T10:40:00' };
    const until = day + 'T11:30:00';
    await submit('/schedules/progress', { ...suggestion, action: 'defer', defer_until: until });
    expect((await inspect()).data.tasks[0]).toMatchObject({ defer_until: until, remaining_minutes: 40 });
    const undo = { ...suggestion, action: 'undo_defer', expected_defer_until: until };
    expect((await api('/schedules/progress', { method: 'POST', body: JSON.stringify({ ...undo, end_time: until }) })).error).toMatch(/占用/);
    await submit('/schedules/progress', undo);
    expect((await inspect()).data.tasks[0].defer_until).toBeFalsy();
    expect((await api('/schedules/progress', { method: 'POST', body: JSON.stringify(undo) })).error).toMatch(/变化/);
    await submit('/schedules/progress', { ...suggestion, action: 'defer', defer_until: until });
    expect(workspace.events).toHaveLength(2);
    const result = await submit('/schedules/progress', {
      ...source, action: 'complete', start_time: until, end_time: day + 'T12:10:00',
    });
    expect((await inspect()).data.tasks).toEqual([]);
    expect(workspace.events.find((item) => item.id === result.event_id)).toMatchObject({
      actual_start_time: null, actual_end_time: null, status: 'completed',
    });
    expect((await api(`/schedules/events/${meeting.id}`)).data).toEqual(meeting);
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

it('retains cloud work slots and other preferences when changing one setting offline', async () => {
  const day = { day_of_week: 3, is_workday: true, work_slots: [{ start_time: '10:00', end_time: '12:00' }] };
  await transactWorkspace((db) => {
    db.preferences = { id: 1, daily_preferences: [day], auto_schedule_enabled: false };
    db.versions['preferences/1'] = 'cloud-base';
  }, { write: true, trackChanges: false });
  const api = createDeviceRequest();
  expect((await api('/user-preferences-v2')).data.daily_preferences).toHaveLength(7);
  const result = await api('/user-preferences-v2', { method: 'PUT', body: JSON.stringify({ default_task_duration: 2 }) });
  expect(result.data.auto_schedule_enabled).toBe(false);
  expect(result.data.daily_preferences[2]).toEqual(day);
  const change = await transactWorkspace((db) => db.pending['preferences/1']);
  expect(change.version).toBe('cloud-base');
  expect(change.value).toEqual(result.data);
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
  const response = { ok: true, json: async () => ({ accepted: [], conflicts: [], records: emptyRecords() }) };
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
    ...emptyRecords(), projects: [{ value: { id: 1, name: '远端项目' }, version: '1'.repeat(64) }],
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

it('keeps an offline edit based on the original version across a concurrent pull', async () => {
  await transactWorkspace((db, recordChange) => {
    db.versions['tasks/2'] = 'original';
    db.tasks = [{ id: 2, title: '离线 1' }];
    recordChange('tasks', 2, db.tasks[0]);
    mergeSyncResponse(db, [], {
      accepted: [], conflicts: [],
      records: { tasks: [{ value: { id: 2, title: '另一端' }, version: 'new' }] },
    });
  }, { write: true });
  await seedPendingRows('tasks', [{ id: 2, title: '离线 2' }]);
  expect(await transactWorkspace((db) => db.pending['tasks/2'].version)).toBe('original');
});

it('drains multiple batches in dependency order without waiting for a timer', async () => {
  await seedPendingRows('events', [{ id: 1, source_type: 'habit', source_id: 8 }]);
  await seedPendingRows('tasks', Array.from({ length: 249 }, (_, i) => ({ id: i + 1, title: 'task' })));
  await seedPendingRows('habits', [{ id: 8, name: '阅读' }]);
  const records = emptyRecords();
  const batches = [];
  vi.stubGlobal('fetch', vi.fn(async (_, options) => {
    const { changes } = JSON.parse(options.body);
    batches.push(changes.map(({ table }) => table));
    for (const { table, value } of changes) records[table].push({ value, version: 'a'.repeat(64) });
    return Response.json({ records, accepted: changes.map(({ table, id }) => `${table}/${id}`), conflicts: [] });
  }));
  const onStatus = vi.fn();
  const stop = startDeviceSync({ apiUrl: 'https://workspace.example.com', passcode: 'test' }, onStatus);
  try {
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('跨端已同步'));
    expect(batches.map((batch) => batch.length)).toEqual([250, 1]);
    expect(batches[0].at(-1)).toBe('habits');
    expect(batches[1]).toEqual(['events']);
    expect(await transactWorkspace((db) => db.pending)).toEqual({});
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});

it('keeps saved records and pending edits when a response omits a table', async () => {
  await transactWorkspace((db) => { db.projects = [{ id: 1, name: '已同步的项目' }]; }, { write: true, trackChanges: false });
  await seedPendingRows('events', [{ id: 3, title: '待同步' }]);
  const records = emptyRecords();
  delete records.projects;
  vi.stubGlobal('fetch', async () => Response.json({ accepted: ['events/3'], conflicts: [], records }));
  const onStatus = vi.fn();
  const stop = startDeviceSync({ apiUrl: 'https://workspace.example.com', passcode: 'test' }, onStatus);
  try {
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith('已保存在本机'));
    const db = await transactWorkspace((workspace) => workspace);
    expect(db.projects[0].name).toBe('已同步的项目');
    expect(db.pending['events/3'].value.title).toBe('待同步');
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});

it.each(['task', 'subtask'])('releases only the deferred %s and preserves its estimate offline', async (sourceType) => {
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
  const until = '2026-12-02T10:30:00';
  const progress = { source_type: sourceType, source_id: source.id, action: 'defer', event_id: event.id, defer_until: until };
  const send = () => api('/schedules/progress', { method: 'POST', body: JSON.stringify(progress) });
  expect((await send()).error).toBeNull();
  expect((await send()).error).toBeTruthy();
  expect((await api(`/${sourceType}s/${source.id}`)).data).toMatchObject({
    status: 'pending', defer_until: until, estimated_hours: 1,
  });
  expect((await api(`/schedules/events/${event.id}`)).data.status).toBe('canceled');
  expect(workspace.tasks[0].status).toBe('pending');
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
