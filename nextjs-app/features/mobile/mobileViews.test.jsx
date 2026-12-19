import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { addDays, format } from 'date-fns';
import { ModalProvider } from '@/context/ModalContext';
import MobileShell from './components/MobileShell';
import MobileBottomSheet from './components/MobileBottomSheet';
import MobileTodayView from './views/MobileTodayView';
import MobileTriageView from './views/MobileTriageView';
import MobileProjectsView from './views/MobileProjectsView';
import MobileProjectDetailView from './views/MobileProjectDetailView';
import MobileSettingsView from './views/MobileSettingsView';
import { usePiAgent } from '@/hooks/usePiAgent';
import useScheduleEvents from '@/features/schedule-planning/hooks/useScheduleEvents';
import useUnscheduledTasks from '@/features/schedule-planning/hooks/useUnscheduledTasks';
import { TASK_LIBRARY_REFRESH_EVENT } from '@/features/schedule-planning/constants';
import { useHabitManager } from '@/features/settings/hooks/useHabitManager';
import {
  createProject,
  createProjectPhase,
  deleteProject,
  expandProjectPhase,
  generateNextProjectPhase,
  getProject,
  getProjects,
  updateProject,
  updateProjectStatus,
} from '@/services/projectService';
import { createTask, deleteTask, getTasks, updateTask } from '@/services/taskService';
import {
  getDailySchedule,
  updateTaskProgress,
  updateScheduleEvent,
  updateScheduleSubtaskStatus,
} from '@/services/scheduleApi';
import { generatePlanAndCreateProject } from '@/services/aiProjectService';
import { checkForAppUpdate, dismissUpdateVersion } from '@/services/appUpdateService';
import { getAppVersionInfo, openExternalUrl } from '@/services/nativeBridge';

let mockPathname = '/m';
const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush }),
  useParams: () => ({ id: '1' }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/hooks/usePiAgent', () => ({
  usePiAgent: vi.fn(),
}));

vi.mock('@/services/appUpdateService', () => ({
  checkForAppUpdate: vi.fn(),
  dismissUpdateVersion: vi.fn(),
}));

vi.mock('@/services/nativeBridge', async (importOriginal) => ({
  ...(await importOriginal()),
  getAppVersionInfo: vi.fn(),
  openExternalUrl: vi.fn(),
}));

vi.mock('@/context/ProjectContext', () => ({
  useProjectPlan: () => ({ plan: null }),
}));

vi.mock('@/services/aiProjectService', () => ({
  generatePlanAndCreateProject: vi.fn(),
}));

vi.mock('@/features/schedule-planning/hooks/useScheduleEvents', () => ({
  default: vi.fn(),
}));

vi.mock('@/features/schedule-planning/hooks/useUnscheduledTasks', () => ({
  default: vi.fn(),
}));

vi.mock('@/features/settings/hooks/useHabitManager', () => ({
  useHabitManager: vi.fn(),
}));

vi.mock('@/services/projectService', () => ({
  getProject: vi.fn(),
  getProjects: vi.fn(),
  createProject: vi.fn(),
  createProjectPhase: vi.fn(),
  expandProjectPhase: vi.fn(),
  generateNextProjectPhase: vi.fn(),
  deleteProject: vi.fn().mockResolvedValue({ data: { message: '项目已删除' }, error: null }),
  updateProject: vi.fn(),
  updateProjectStatus: vi.fn().mockResolvedValue({ data: {}, error: null }),
}));

vi.mock('@/services/taskService', () => ({
  getTasks: vi.fn(),
  deleteTask: vi.fn(),
  updateTask: vi.fn(),
  createTask: vi.fn().mockResolvedValue({ data: { id: 99 }, error: null }),
  updateTaskStatus: vi.fn().mockResolvedValue({ data: {}, error: null }),
}));

vi.mock('@/services/scheduleApi', () => ({
  getPlanningInputs: vi.fn().mockResolvedValue({ data: null, error: null }),
  getDayPreference: vi.fn().mockResolvedValue({ data: null, error: null }),
  getDailySchedule: vi.fn().mockResolvedValue({ data: [], error: null }),
  createScheduleEvent: vi.fn().mockResolvedValue({ data: { id: 10 }, error: null }),
  updateTaskProgress: vi.fn(),
  updateScheduleEvent: vi.fn(),
  updateScheduleSubtaskStatus: vi.fn(),
}));

async function renderMobileSchedule(events) {
  const { default: actualUseScheduleEvents } = await vi.importActual(
    '@/features/schedule-planning/hooks/useScheduleEvents'
  );
  useScheduleEvents.mockImplementation(actualUseScheduleEvents);
  useUnscheduledTasks.mockReturnValue({ tasks: [], loading: false, refetch: vi.fn() });
  getDailySchedule.mockResolvedValue({ data: events, error: null });
  await act(async () => {
    render(<ModalProvider><MobileTodayView /></ModalProvider>);
  });
}

describe('Independent Mobile UI (/m/*)', () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockPathname = '/m';
    checkForAppUpdate.mockResolvedValue({ status: 'up-to-date' });
    useHabitManager.mockReturnValue({ habits: [], isLoading: false, addHabit: vi.fn(), removeHabit: vi.fn() });
  });

  const availableUpdate = {
    status: 'available',
    version: '1.2.0',
    remote: { release_notes: '改进离线体验', download_url: 'https://example.com/pathwise.apk' },
  };

  it('MobileShell renders 5 bottom tabs in order, active state, desktop switcher, and offline banner', async () => {
    mockPathname = '/m/triage';
    const { container } = render(
      <ModalProvider>
        <MobileShell>
          <div>内容区</div>
        </MobileShell>
      </ModalProvider>
    );

    // 5 Tab 固定顺序：今日、速记、助手、项目、设置
    const nav = screen.getByRole('navigation', { name: '移动版底部导航' });
    const labels = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent.trim());
    expect(labels).toEqual(['今日', '速记', '助手', '项目', '设置']);
    expect(nav.querySelector('ul')).toHaveClass('grid-cols-5');

    expect(screen.getByText('AI 助手')).toBeInTheDocument();
    expect(screen.getByText('对话、整理与立项')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '助手' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '速记' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: '切换桌面版' })).toHaveAttribute(
      'href',
      '/create?mode=triage'
    );
    // 助手全屏对话页锁死视口高度，底部导航随 flex 布局自然贴底，不遮挡输入框
    expect(container.firstChild).toHaveClass('overflow-hidden');
    expect(nav).toHaveClass('shrink-0');
    expect(nav).not.toHaveClass('fixed');

    fireEvent(window, new Event('offline'));
    expect(await screen.findByText(/当前处于离线状态/)).toBeInTheDocument();

    fireEvent(window, new Event('online'));
    await waitFor(() => {
      expect(screen.queryByText(/当前处于离线状态/)).not.toBeInTheDocument();
    });
  });

  it('MobileShell 将 /m/inspirations 作为「速记」主 Tab（无返回箭头）并高亮「速记」', () => {
    mockPathname = '/m/inspirations';
    render(
      <ModalProvider>
        <MobileShell>
          <div>速记内容</div>
        </MobileShell>
      </ModalProvider>
    );

    const header = within(screen.getByRole('banner'));
    expect(header.getByText('速记')).toBeInTheDocument();
    expect(header.getByText('随时记录碎片想法')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '速记' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '助手' })).not.toHaveAttribute('aria-current');
    // 已是主 Tab，不再显示返回箭头
    expect(screen.queryByRole('link', { name: '返回项目列表' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '切换桌面版' })).toHaveAttribute(
      'href',
      '/inspirations'
    );
  });

  it.each(['/m/triage', '/m/triage/ai'])(
    'MobileShell 将 %s 作为统一 AI 助手入口且高亮「助手」',
    (pathname) => {
      mockPathname = pathname;
      render(
        <ModalProvider>
          <MobileShell>
            <div>助手内容</div>
          </MobileShell>
        </ModalProvider>
      );

      expect(screen.getByText('AI 助手')).toBeInTheDocument();
      expect(screen.getByText('对话、整理与立项')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '助手' })).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('link', { name: '速记' })).not.toHaveAttribute('aria-current');
    }
  );

  it('MobileBottomSheet closes on Escape and close button', () => {
    const onClose = vi.fn();
    render(
      <MobileBottomSheet open title="抽屉标题" onClose={onClose}>
        <p>抽屉内容</p>
      </MobileBottomSheet>
    );

    expect(screen.getByText('抽屉标题')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '关闭抽屉' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('自动发现更新后可从顶部查看说明、前往下载或忽略版本', async () => {
    checkForAppUpdate.mockResolvedValue(availableUpdate);
    openExternalUrl.mockResolvedValue(true);
    render(<ModalProvider><MobileShell><div>内容区</div></MobileShell></ModalProvider>);

    const viewUpdate = await screen.findByRole('button', { name: '查看更新' });
    expect(checkForAppUpdate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('banner')).toContainElement(viewUpdate);
    fireEvent.click(viewUpdate);
    const dialog = screen.getByRole('dialog', { name: '发现新版本 1.2.0' });
    expect(within(dialog).getByText('改进离线体验')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '前往下载' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(openExternalUrl).toHaveBeenCalledWith(availableUpdate.remote.download_url);

    fireEvent.click(viewUpdate);
    fireEvent.click(screen.getByRole('button', { name: '暂不提示' }));
    expect(dismissUpdateVersion).toHaveBeenCalledWith('1.2.0');
    expect(viewUpdate).not.toBeInTheDocument();
  });

  it.each([false, true])('在线或本机设置均可查看版本和检查更新（本机：%s）', async (device) => {
    getAppVersionInfo.mockResolvedValue({ version: '1.0.0', versionCode: 10, platform: 'android' });
    checkForAppUpdate
      .mockResolvedValueOnce({ status: 'up-to-date' })
      .mockResolvedValueOnce(availableUpdate)
      .mockResolvedValueOnce({ status: 'error', error: '当前处于离线状态，联网后可检查更新。' });
    render(<MobileSettingsView deviceModelSettings={device ? <div>本机模型配置</div> : null} />);
    fireEvent.click(screen.getByRole('tab', { name: '关于与更新' }));
    const about = within(screen.getByRole('region', { name: '关于与更新' }));
    expect(await about.findByText('1.0.0')).toBeInTheDocument();
    expect(about.getByText('10')).toBeInTheDocument();
    expect(about.getByText('Android')).toBeInTheDocument();

    const check = about.getByRole('button', { name: '检查更新' });
    fireEvent.click(check);
    expect(await about.findByText('已是最新版本。')).toBeInTheDocument();
    expect(checkForAppUpdate).toHaveBeenCalledWith({ force: true });

    fireEvent.click(check);
    expect(await about.findByText('发现新版本 1.2.0')).toBeInTheDocument();
    expect(about.getByText('改进离线体验')).toBeInTheDocument();
    expect(about.getByRole('button', { name: '前往下载' })).toBeEnabled();

    fireEvent.click(check);
    expect(await about.findByText('当前处于离线状态，联网后可检查更新。')).toBeInTheDocument();
  });

  it('opens device sync status only when a click handler is supplied', () => {
    const onSyncStatusClick = vi.fn();
    const { rerender } = render(
      <ModalProvider>
        <MobileShell deviceWorkspace deviceSyncLabel="有修改待确认" />
      </ModalProvider>
    );
    expect(screen.getByRole('status')).toHaveTextContent('有修改待确认');
    expect(screen.queryByRole('button', { name: '有修改待确认' })).not.toBeInTheDocument();

    rerender(
      <ModalProvider>
        <MobileShell deviceWorkspace deviceSyncLabel="有修改待确认" onSyncStatusClick={onSyncStatusClick} />
      </ModalProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: '有修改待确认' }));
    expect(onSyncStatusClick).toHaveBeenCalledOnce();
  });

  it('renders the sync and backup tab only when device settings are supplied', () => {
    const modelSettings = <p>本机模型设置</p>;
    const { rerender } = render(<MobileSettingsView deviceModelSettings={modelSettings} />);
    expect(screen.queryByRole('tab', { name: '同步与备份' })).not.toBeInTheDocument();

    rerender(<MobileSettingsView deviceModelSettings={modelSettings} deviceSyncSettings={<p>本地数据备份</p>} />);
    const tab = screen.getByRole('tab', { name: '同步与备份' });
    fireEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('本地数据备份')).toBeVisible();
  });

  it('shows one focus item and defers project suggestions and editing until requested', async () => {
    vi.setSystemTime(new Date('2026-11-29T09:05:00'));
    const handleStatusToggle = vi.fn();
    const handleDeleteEvent = vi.fn();
    const createTaskEvent = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const activeEvent = {
      id: 1,
      title: '完成 Android 双端同步',
      project_id: 7,
      project_name: '移动端升级',
      status: 'in_progress',
      start_time: '2026-11-29T09:00:00',
      end_time: '2026-11-29T10:30:00',
      actual_start_time: new Date(Date.now() - 65000).toISOString(),
    };

    useScheduleEvents.mockReturnValue({
      clearError: vi.fn(),
      createCustomEvent: vi.fn().mockResolvedValue(true),
      createTaskEvent,
      currentDate: new Date(),
      error: '',
      events: [activeEvent],
      groupedEvents: { 上午: [activeEvent], 下午: [], 晚上: [], 待安排: [] },
      handleDateChange: vi.fn(),
      handleDeleteEvent,
      handleGenerateDaily: vi.fn(),
      handleStatusToggle,
      isEventMutating: () => false,
      loading: false,
    });

    useUnscheduledTasks.mockReturnValue({
      tasks: [
        {
          id: 88,
          title: '配置 Capacitor Android',
          project_name: '移动端升级',
          estimated_hours: 2,
          is_overdue_scheduled: true,
        },
      ],
      loading: false,
      refetch: vi.fn(),
    });

    render(<MobileTodayView />);

    // 速记已升级为底部主 Tab，今日页不再保留重复的跳转入口
    expect(screen.queryByRole('link', { name: '记一条灵感' })).not.toBeInTheDocument();

    expect(screen.getByText('现在')).toBeInTheDocument();
    expect(screen.queryByText('来自项目的待排任务')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /从任务库添加/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删除「/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(handleStatusToggle).toHaveBeenCalledWith(activeEvent, expect.objectContaining({ action: 'complete' }));

    // 验证删除日程传递的是完整事件对象而非裸 ID
    fireEvent.click(screen.getByRole('button', { name: '全天' }));
    fireEvent.click(screen.getByRole('button', { name: '查看「完成 Android 双端同步」' }));
    fireEvent.click(screen.getByRole('button', { name: '删除「完成 Android 双端同步」' }));
    expect(handleDeleteEvent).toHaveBeenCalledWith(activeEvent);

    fireEvent.click(screen.getByRole('button', { name: '添加日程' }));
    fireEvent.click(screen.getByRole('button', { name: /从任务库添加/ }));
    expect(screen.getByText('逾期回流')).toBeInTheDocument();
    expect((await screen.findAllByText('配置 Capacitor Android')).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: /^加入/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^加入/ })).toBeEnabled());
    expect(screen.queryByText('「配置 Capacitor Android」已在日程中')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^加入/ }));
    await waitFor(() => {
      expect(createTaskEvent).toHaveBeenCalledTimes(2);
      expect(screen.getByText('「配置 Capacitor Android」已在日程中')).toBeInTheDocument();
    });
  });

  it.each(['subtask', 'custom'])('MobileTodayView completes an old in-progress %s without restarting a clock', async (sourceType) => {
    const actualStart = new Date(Date.now() - 60000).toISOString();
    const event = {
      id: 12,
      title: '复习笔记',
      source_type: sourceType,
      source_id: sourceType === 'custom' ? null : 8,
      status: 'in_progress',
      actual_start_time: actualStart,
      start_time: actualStart,
      end_time: new Date(Date.now() + 60000).toISOString(),
      actual_end_time: null,
    };
    updateTaskProgress.mockResolvedValue({ data: { action: 'complete' } });
    updateScheduleEvent.mockResolvedValue({ data: { ...event, status: 'completed' } });
    const refreshListener = vi.fn();
    window.addEventListener(TASK_LIBRARY_REFRESH_EVENT, refreshListener);
    try {
      await renderMobileSchedule([event]);
      expect(screen.queryByText(/计时|暂停/)).not.toBeInTheDocument();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '完成' })); });
      if (sourceType === 'custom') {
        expect(updateScheduleEvent).toHaveBeenCalledWith(12, { status: 'completed' });
        expect(updateTaskProgress).not.toHaveBeenCalled();
      } else {
        expect(updateTaskProgress).toHaveBeenCalledWith({ source_id: 8, source_type: 'subtask', event_id: 12, action: 'complete' });
        expect(refreshListener).toHaveBeenCalledTimes(1);
      }
    } finally {
      window.removeEventListener(TASK_LIBRARY_REFRESH_EVENT, refreshListener);
      updateTaskProgress.mockReset();
      updateScheduleEvent.mockReset();
    }
  });

  it('MobileTodayView edits an event and removes it from the current list after rescheduling', async () => {
    const today = format(new Date(), 'yyyy-MM-dd');
    const tomorrow = format(addDays(new Date(), 1), 'yyyy-MM-dd');
    const event = {
      id: 13,
      title: '整理手稿',
      description: '旧备注',
      status: 'pending',
      start_time: `${today}T09:00:00`,
      end_time: `${today}T10:00:00`,
    };
    await renderMobileSchedule([event]);
    fireEvent.click(screen.getByRole('button', { name: '全天' }));
    fireEvent.click(await screen.findByRole('button', { name: '查看「整理手稿」' }));
    fireEvent.click(await screen.findByRole('button', { name: '编辑日程「整理手稿」' }));
    const sheet = within(screen.getByRole('dialog', { name: '编辑日程' }));
    expect(sheet.getByLabelText('日期')).toHaveValue(today);
    expect(sheet.getByLabelText('开始时间')).toHaveValue('09:00');
    expect(sheet.getByLabelText('结束时间')).toHaveValue('10:00');
    fireEvent.change(sheet.getByLabelText('日程标题'), { target: { value: '复核手稿' } });
    fireEvent.change(sheet.getByLabelText('备注'), { target: { value: '校对日期' } });
    fireEvent.change(sheet.getByLabelText('开始时间'), { target: { value: '00:30' } });
    fireEvent.click(sheet.getByRole('button', { name: '改期到明天' }));
    expect(sheet.getByLabelText('日期')).toHaveValue(tomorrow);
    fireEvent.change(sheet.getByLabelText('结束时间'), { target: { value: '00:20' } });
    fireEvent.click(sheet.getByRole('button', { name: '保存' }));
    expect(await sheet.findByText('结束时间须晚于开始时间。')).toBeInTheDocument();
    expect(updateScheduleEvent).not.toHaveBeenCalled();
    fireEvent.change(sheet.getByLabelText('结束时间'), { target: { value: '01:30' } });
    updateScheduleEvent.mockResolvedValueOnce({ data: null, error: null });
    getDailySchedule.mockResolvedValue({ data: [], error: null });
    await act(async () => {
      fireEvent.click(sheet.getByRole('button', { name: '保存' }));
    });

    expect(await screen.findByText(`日程已改期至 ${tomorrow}。`)).toBeInTheDocument();
    expect(updateScheduleEvent).toHaveBeenCalledWith(event.id, {
      title: '复核手稿',
      description: '校对日期',
      start_time: `${tomorrow}T00:30:00`,
      end_time: `${tomorrow}T01:30:00`,
    });
    expect(getDailySchedule).toHaveBeenCalledWith(tomorrow);
    expect(getDailySchedule).toHaveBeenCalledTimes(3);
    expect(getDailySchedule).toHaveBeenLastCalledWith(today);
    expect(screen.queryByRole('dialog', { name: '编辑日程' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /编辑日程「(?:整理|复核)手稿」/ })).not.toBeInTheDocument();
  });

  it('MobileSettingsView displays the saved repeat days and local clock times', () => {
    useHabitManager.mockReturnValue({
      habits: [
        { id: 1, name: '阅读', repeat_days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], start_time: '09:00:00', end_time: '09:30:00' },
        { id: 2, name: '晨跑', repeat_days: ['Fri', 'Thu', 'Wed', 'Tue', 'Mon'], start_time: '07:30', end_time: '08:00' },
        { id: 3, name: '练字', repeat_days: ['Wed', 'Mon'], start_time: '20:00:00', end_time: '20:45:00', duration_minutes: 30 },
        { id: 4, name: '旧习惯', frequency: 'weekdays', duration_minutes: 15 },
      ],
      isLoading: false,
      addHabit: vi.fn(),
      removeHabit: vi.fn(),
    });
    render(<MobileSettingsView deviceModelSettings={<div>设备模型设置</div>} />);
    fireEvent.click(screen.getByRole('tab', { name: '习惯管理' }));
    expect(screen.getByText('每天 · 09:00–09:30')).toBeInTheDocument();
    expect(screen.getByText('工作日 · 07:30–08:00')).toBeInTheDocument();
    expect(screen.getByText('周一、周三 · 20:00–20:45')).toBeInTheDocument();
    expect(screen.getByText('工作日 · 15 分钟')).toBeInTheDocument();
  });

  it('MobileTriageView sends prompt, uses popup confirmations, and prunes created candidates', async () => {
    const sendMessage = vi.fn();
    const resetSession = vi.fn();
    const updateProfileState = vi.fn();
    generatePlanAndCreateProject.mockResolvedValue({ data: { id: 55, name: 'Android App 打包' } });

    usePiAgent.mockReturnValue({
      messages: [
        { id: 'u1', role: 'user', content: '想做个 Android 客户端' },
        { id: 'a1', role: 'assistant', content: '已整理 1 个候选项目和 1 条待办。' },
      ],
      profileState: {
        summary: '移动端升级计划',
        candidateProjects: [{ id: 'p1', title: 'Android App 打包', goal: '生成可安装 APK' }],
        looseTodos: [{ id: 't1', title: '确认图标尺寸', estimatedMinutes: 20 }],
        openQuestions: [],
        readyToConverge: true,
        turnCount: 1,
        projectMutationVersion: 0,
        lastProjectMutation: null,
      },
      isStreaming: false,
      activeTool: null,
      error: null,
      sendMessage,
      updateProfileState,
      abort: vi.fn(),
      resetSession,
    });

    const { container } = render(<MobileTriageView />);

    // 底部已有独立的「速记」Tab，顶栏不再保留重复的「灵感碎片」跳转入口
    expect(screen.queryByRole('link', { name: '灵感碎片' })).not.toBeInTheDocument();

    // 根容器使用弹性自适应高度，不再写死 calc(100dvh-134px)
    expect(container.firstChild).toHaveClass('flex-1', 'min-h-0');
    expect(container.firstChild.className).not.toContain('134px');

    // 仅用户消息呈气泡框，AI 回复全宽无气泡框铺排
    const userRow = container.querySelector('[data-message-role="user"]');
    const assistantRow = container.querySelector('[data-message-role="assistant"]');
    expect(userRow?.firstElementChild).toHaveClass('rounded-2xl', 'bg-paper-muted');
    expect(assistantRow).toHaveClass('w-full');
    expect(assistantRow).not.toHaveClass('rounded-2xl');
    expect(assistantRow).not.toHaveClass('border');

    fireEvent.change(screen.getByLabelText('移动端灵感输入'), {
      target: { value: '帮我直接建个项目' },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(sendMessage).toHaveBeenCalledWith('帮我直接建个项目', { source: 'mobile-triage' });

    // 打开候选项抽屉，验证一键批准弹出确认框与单条立项自动清理候选清单
    fireEvent.click(screen.getByRole('button', { name: /候选项 \(2\)/ }));
    expect(await screen.findByText('Android App 打包')).toBeInTheDocument();
    expect(screen.getByText('确认图标尺寸')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '一键批准' }));
    expect(await screen.findByText(/确认批准全部 1 个项目/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    fireEvent.click(screen.getByRole('button', { name: '立项' }));
    await waitFor(() => {
      expect(generatePlanAndCreateProject).toHaveBeenCalledWith(
        expect.objectContaining({ goal: '生成可安装 APK', creation_key: expect.any(String) })
      );
      expect(createProject).not.toHaveBeenCalled();
      expect(screen.queryByText('Android App 打包')).not.toBeInTheDocument();
    });
    expect(updateProfileState).toHaveBeenCalled();

    // 关闭抽屉后测试「清空」弹出式确认框
    fireEvent.click(screen.getByRole('button', { name: '关闭抽屉' }));
    fireEvent.click(screen.getByRole('button', { name: '手动清空灵感对话' }));
    expect(await screen.findByText('清空灵感对话？')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认清空' }));
    expect(resetSession).toHaveBeenCalledTimes(1);
  });

  it('MobileProjectsView filters projects and creates a new project via bottom sheet', async () => {
    getProjects.mockResolvedValue([
      { id: 1, name: '移动版升级', status: 'in_progress', priority: 'high', progress: 60, completed_tasks: 3, total_tasks: 5 },
      { id: 2, name: '旧归档项目', status: 'completed', priority: 'low', progress: 100, completed_tasks: 2, total_tasks: 2 },
    ]);
    createProject.mockResolvedValue({ id: 3, name: '新测试项目' });

    render(<MobileProjectsView />);

    expect(await screen.findByText('移动版升级')).toBeInTheDocument();
    expect(screen.getByText('旧归档项目')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '进行中' }));
    expect(screen.getByText('移动版升级')).toBeInTheDocument();
    expect(screen.queryByText('旧归档项目')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '已完成' }));
    fireEvent.click(screen.getByRole('button', { name: '新建' }));
    fireEvent.change(screen.getByLabelText('项目名称'), { target: { value: '新测试项目' } });
    fireEvent.click(screen.getByRole('button', { name: '创建项目' }));

    await waitFor(() => {
      expect(createProject).toHaveBeenCalledWith(
        expect.objectContaining({ name: '新测试项目', status: 'in_progress' })
      );
    });
    fireEvent.change(await screen.findByLabelText('项目第一步'), { target: { value: '整理资料' } });
    fireEvent.click(screen.getByRole('button', { name: '保存第一步' }));
    await waitFor(() => expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ project_id: 3, title: '整理资料' })));
    expect(createProject).toHaveBeenCalledTimes(1);
  });

  it('MobileProjectsView hides archived from all, supports left-swipe archive/restore and delete confirm', async () => {
    getProjects.mockResolvedValue([
      { id: 1, name: '活跃项目', status: 'in_progress', priority: 'high', progress: 30, completed_tasks: 1, total_tasks: 3 },
      { id: 2, name: '已封存项目', status: 'archived', priority: 'low', progress: 100, completed_tasks: 2, total_tasks: 2 },
    ]);

    render(<MobileProjectsView />);

    // 默认「全部」隐藏已归档项目
    expect(await screen.findByText('活跃项目')).toBeInTheDocument();
    expect(screen.queryByText('已封存项目')).not.toBeInTheDocument();

    // 左滑活跃项目露出归档和删除操作，点击归档
    const activeCardLink = screen.getByText('活跃项目').closest('a');
    fireEvent.touchStart(activeCardLink, { touches: [{ clientX: 220, clientY: 100 }] });
    fireEvent.touchMove(activeCardLink, { touches: [{ clientX: 110, clientY: 102 }] });
    fireEvent.touchEnd(activeCardLink);

    fireEvent.click(screen.getByRole('button', { name: '归档「活跃项目」' }));
    await waitFor(() => {
      expect(updateProjectStatus).toHaveBeenCalledWith(1, 'archived');
      expect(screen.queryByText('活跃项目')).not.toBeInTheDocument();
    });

    // 切到「已归档」可查看并取消归档或删除
    fireEvent.click(screen.getByRole('tab', { name: '已归档' }));
    expect(screen.getByText('已封存项目')).toBeInTheDocument();
    expect(screen.getByText('活跃项目')).toBeInTheDocument();

    const archivedLink = screen.getByText('已封存项目').closest('a');
    fireEvent.touchStart(archivedLink, { touches: [{ clientX: 220, clientY: 100 }] });
    fireEvent.touchMove(archivedLink, { touches: [{ clientX: 110, clientY: 101 }] });
    fireEvent.touchEnd(archivedLink);

    fireEvent.click(screen.getByRole('button', { name: '删除「已封存项目」' }));
    expect(await screen.findByText(/确定要永久删除项目「已封存项目」吗/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(deleteProject).toHaveBeenCalledWith(2);
      expect(screen.queryByText('已封存项目')).not.toBeInTheDocument();
    });
  });

  it('MobileProjectDetailView reveals one left-swipe delete action and refreshes after confirmation', async () => {
    getProject.mockResolvedValue({ data: { id: 1, name: '整理资料', status: 'in_progress' }, error: null });
    const first = { id: 11, title: '列提纲' };
    const second = { id: 12, title: '校对资料' };
    getTasks.mockResolvedValueOnce([first, second]).mockResolvedValue([first]);
    deleteTask.mockResolvedValue({ data: null, error: null });
    render(<MobileProjectDetailView />);

    const firstCard = await screen.findByRole('button', { name: '编辑任务「列提纲」' });
    expect(screen.getByRole('link', { name: '查看今日路线' })).toHaveAttribute('href', '/m?project=1');
    const secondCard = screen.getByRole('button', { name: '编辑任务「校对资料」' });
    const swipe = (card, endX) => {
      fireEvent.touchStart(card, { touches: [{ clientX: 160, clientY: 100 }] });
      fireEvent.touchMove(card, { touches: [{ clientX: endX, clientY: 101 }] });
      fireEvent.touchEnd(card);
    };

    swipe(firstCard, 245);
    expect(screen.queryByRole('button', { name: '删除任务「列提纲」' })).not.toBeInTheDocument();
    swipe(firstCard, 70);
    expect(screen.getByRole('button', { name: '删除任务「列提纲」' })).toBeInTheDocument();
    swipe(secondCard, 70);
    expect(screen.queryByRole('button', { name: '删除任务「列提纲」' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '删除任务「校对资料」' }));
    const confirm = within(screen.getByRole('dialog', { name: '删除任务' }));
    expect(confirm.getByText(/确定要删除任务「校对资料」/)).toBeInTheDocument();
    expect(deleteTask).not.toHaveBeenCalled();
    fireEvent.click(confirm.getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '删除任务' })).not.toBeInTheDocument());
    expect(deleteTask).toHaveBeenCalledWith(second.id);
    expect(getTasks).toHaveBeenCalledTimes(2);
    expect(firstCard).toBeInTheDocument();
    expect(secondCard).not.toBeInTheDocument();
  });

  it('MobileProjectDetailView edits task details and toggles subtasks in the sheet', async () => {
    getProject.mockResolvedValue({ data: { id: 1, name: '整理资料' }, error: null });
    const task = {
      id: 11,
      title: '列提纲',
      description: '旧描述',
      estimated_hours: 1,
      subtasks: [{ id: 21, title: '收集参考资料', status: 'pending' }],
    };
    getTasks.mockImplementation(async () => [{ ...task, subtasks: task.subtasks.map((subtask) => ({ ...subtask })) }]);
    updateTask.mockResolvedValue({ data: {}, error: null });
    updateScheduleSubtaskStatus.mockImplementation(async (_id, status) => {
      task.subtasks[0].status = status;
      return { data: task.subtasks[0], error: null };
    });
    render(<MobileProjectDetailView />);

    const taskCard = await screen.findByRole('button', { name: '编辑任务「列提纲」' });
    expect(screen.queryByRole('button', { name: '添加启动链接' })).not.toBeInTheDocument();
    fireEvent.click(taskCard);
    const sheet = within(screen.getByRole('dialog', { name: '编辑任务' }));
    expect(sheet.getByRole('button', { name: '添加启动链接' })).toBeInTheDocument();
    expect(sheet.getByLabelText('任务标题')).toHaveValue('列提纲');
    expect(sheet.getByLabelText('描述')).toHaveValue('旧描述');
    expect(sheet.getByLabelText('预计工时（小时）')).toHaveValue(1);
    const subtask = sheet.getByRole('checkbox', { name: '收集参考资料' });
    fireEvent.click(subtask);
    await waitFor(() => expect(subtask).toBeChecked());
    expect(updateScheduleSubtaskStatus).toHaveBeenNthCalledWith(1, 21, 'completed');
    fireEvent.click(subtask);
    await waitFor(() => expect(subtask).not.toBeChecked());
    expect(updateScheduleSubtaskStatus).toHaveBeenNthCalledWith(2, 21, 'pending');

    fireEvent.change(sheet.getByLabelText('任务标题'), { target: { value: '完善提纲' } });
    fireEvent.change(sheet.getByLabelText('描述'), { target: { value: '补充参考资料' } });
    fireEvent.change(sheet.getByLabelText('预计工时（小时）'), { target: { value: '2.5' } });
    fireEvent.click(sheet.getByRole('button', { name: '保存' }));
    expect(await screen.findByRole('button', { name: '编辑任务「完善提纲」' })).toHaveTextContent('约 2.5h');
    expect(updateTask).toHaveBeenCalledWith(11, {
      title: '完善提纲',
      description: '补充参考资料',
      estimated_hours: 2.5,
    });
    expect(screen.queryByRole('dialog', { name: '编辑任务' })).not.toBeInTheDocument();
  });

  it('MobileProjectDetailView opens the project editor from the action sheet', async () => {
    getProject.mockResolvedValue({
      data: { id: 1, name: '整理资料', description: '旧说明', priority: 'low', end_date: '2026-12-05' },
      error: null,
    });
    getTasks.mockResolvedValue([]);
    updateProject.mockResolvedValue({ data: {}, error: null });
    render(<MobileProjectDetailView />);

    fireEvent.click(await screen.findByRole('button', { name: '更多项目操作' }));
    fireEvent.click(screen.getByRole('button', { name: '编辑项目信息' }));
    expect(screen.queryByRole('dialog', { name: '项目操作' })).not.toBeInTheDocument();
    const sheet = within(screen.getByRole('dialog', { name: '编辑项目信息' }));
    expect(sheet.getByLabelText('截止日期')).toHaveValue('2026-12-05');
    fireEvent.change(sheet.getByLabelText('项目名称'), { target: { value: '资料归档' } });
    fireEvent.change(sheet.getByLabelText('描述'), { target: { value: '保留索引' } });
    fireEvent.change(sheet.getByLabelText('优先级'), { target: { value: 'urgent' } });
    fireEvent.change(sheet.getByLabelText('截止日期'), { target: { value: '2026-12-15' } });
    fireEvent.click(sheet.getByRole('button', { name: '保存' }));

    expect(await screen.findByRole('heading', { name: '资料归档' })).toBeInTheDocument();
    expect(screen.getByText('截止 2026-12-15')).toBeInTheDocument();
    expect(updateProject).toHaveBeenCalledWith(1, {
      name: '资料归档',
      description: '保留索引',
      priority: 'urgent',
      end_date: '2026-12-15',
    });
    expect(screen.queryByRole('dialog', { name: '编辑项目信息' })).not.toBeInTheDocument();
  });

  it('shows the upcoming outline directly in an empty mobile project', async () => {
    getProject.mockResolvedValue({ data: { id: 1, name: '设计手册', status: 'in_progress',
      phases: [{ id: 10, order: 1, title: '画封面', is_expanded: false, status: 'outline', total_tasks: 0 }] } });
    getTasks.mockResolvedValue({ tasks: [] });
    render(<MobileProjectDetailView />);
    expect(await screen.findByText('下一阶段 · 画封面')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '展开阶段任务' }));
    expect(screen.getByRole('button', { name: 'AI 展开本阶段任务' })).toBeVisible();
    expect(expandProjectPhase).not.toHaveBeenCalled();
  });

  it('MobileProjectDetailView guides into next phase and supports expanding and adding phases', async () => {
    getProject.mockResolvedValue({
      data: {
        id: 1,
        name: '滚动波移动项目',
        status: 'in_progress',
        progress: 100,
        phases: [
          {
            id: 10,
            order: 1,
            title: '准备阶段',
            is_expanded: true,
            status: 'completed',
            total_tasks: 1,
            completed_tasks: 1,
          },
          {
            id: 11,
            order: 2,
            title: '核心研发',
            deliverable: '跑通主链路',
            estimated_hours: 10,
            is_expanded: false,
            status: 'outline',
            total_tasks: 0,
            completed_tasks: 0,
          },
        ],
      },
      error: null,
    });
    getTasks.mockResolvedValue({
      tasks: [{ id: 100, phase_id: 10, title: '完成调研', status: 'completed', estimated_hours: 2 }],
    });
    expandProjectPhase.mockResolvedValue({
      data: { phase: { id: 11, title: '核心研发' }, created_tasks: [{ id: 101 }] },
      error: null,
    });
    createProjectPhase.mockResolvedValue({
      data: { phase: { id: 12, order: 3, title: '发布验收' } },
      error: null,
    });

    render(<MobileProjectDetailView />);

    expect(await screen.findByText('阶段 1 已全部完成')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '进入阶段 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'AI 展开本阶段任务' }));

    await waitFor(() => {
      expect(expandProjectPhase).toHaveBeenCalledWith(1, 11, { additional_context: undefined });
    });

    fireEvent.click(screen.getByRole('tab', { name: /阶段路标/ }));
    fireEvent.click(screen.getByRole('button', { name: /新增下一阶段/ }));
    fireEvent.click(screen.getByRole('tab', { name: '手动新建阶段' }));
    fireEvent.change(screen.getByLabelText('阶段名称'), { target: { value: '发布验收' } });
    fireEvent.click(screen.getByRole('button', { name: '创建阶段' }));

    await waitFor(() => {
      expect(createProjectPhase).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ title: '发布验收' })
      );
    });
  });
});
