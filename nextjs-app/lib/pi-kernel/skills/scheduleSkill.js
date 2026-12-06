import { Type } from '@mariozechner/pi-ai';
import {
  fetchDaySchedule,
  fetchScheduleOverview,
  formatDaySchedule,
  formatScheduleOverview,
} from '../assistantContextBridge.js';

const clampNumber = (value, fallback, min, max) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(Math.round(parsed), min), max);
};

const scheduleOverviewSchema = Type.Object({
  startDate: Type.Optional(
    Type.String({ description: '起始日期 YYYY-MM-DD，默认今天' })
  ),
  days: Type.Optional(
    Type.Number({ description: '往后看多少天（默认 7，上限 14）' })
  ),
});

const dayScheduleSchema = Type.Object({
  date: Type.Optional(Type.String({ description: '要查看的日期 YYYY-MM-DD，默认今天' })),
});

const SCHEDULE_SKILL_GUIDE = [
  '- `get_schedule_overview`：按天聚合的忙碌概览（每天几项、占几小时、哪几天全空），不含具体事件明细。想知道「最近忙不忙」时先调它。',
  '- `get_day_schedule`：查看某一天的具体日程明细，用于确认某天能否塞进新安排。',
  '- 涉及「今天」「明天」「下周」等相对日期且不确定具体日期时，先调用 `get_current_time` 换算成 YYYY-MM-DD。',
  '- 读不到数据时（后端未响应）不要反复重试，如实告诉用户即可。',
].join('\n');

export function createScheduleSkill({ userId = 1 }) {
  return {
    id: 'schedule',
    name: '日程查询',
    description: '查看未来多天忙碌概览与指定日期的具体日程明细，辅助判断时间负载。',
    guide: SCHEDULE_SKILL_GUIDE,
    tools: [
      {
        name: 'get_schedule_overview',
        label: '查看日程概览',
        description:
          '【只读】按天聚合的忙碌概览：每天有几项日程、占用几小时、哪几天全空。不含具体事件明细。用于判断用户近期忙不忙。',
        parameters: scheduleOverviewSchema,
        execute: async (_toolCallId, params = {}) => {
          const days = clampNumber(params.days, 7, 1, 14);
          const data = await fetchScheduleOverview(userId, {
            startDate: typeof params.startDate === 'string' ? params.startDate : undefined,
            days,
          });
          if (!data) {
            return {
              content: [{ type: 'text', text: '日程概览读取失败（后端未响应），请直接询问用户。' }],
              details: { ok: false, reason: 'backend-unavailable' },
            };
          }
          return {
            content: [
              {
                type: 'text',
                text: `未来 ${days} 天负载概览（共 ${data.total_events ?? 0} 项日程）：\n${formatScheduleOverview(data)}`,
              },
            ],
            details: { ok: true, totalEvents: data.total_events ?? 0 },
          };
        },
      },
      {
        name: 'get_day_schedule',
        label: '查看某天日程',
        description:
          '【只读】查看某一天的具体日程明细（时段、标题、状态、总忙碌小时数）。用于确认某一天到底有没有空。',
        parameters: dayScheduleSchema,
        execute: async (_toolCallId, params = {}) => {
          const data = await fetchDaySchedule(userId, {
            day: typeof params.date === 'string' ? params.date : undefined,
          });
          if (!data) {
            return {
              content: [{ type: 'text', text: '当天日程读取失败（后端未响应），请直接询问用户。' }],
              details: { ok: false, reason: 'backend-unavailable' },
            };
          }
          return {
            content: [{ type: 'text', text: formatDaySchedule(data) }],
            details: { ok: true, date: data.date, total: data.total ?? 0 },
          };
        },
      },
    ],
  };
}
