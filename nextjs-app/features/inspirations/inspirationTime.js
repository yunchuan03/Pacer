import { addDays, set, startOfDay, startOfWeek } from 'date-fns';

function number(text) {
  if (/^\d+$/.test(text)) return Number(text);
  const digit = (ch) => '零一二三四五六七八九'.indexOf(ch === '两' ? '二' : ch);
  if (!text.includes('十')) return digit(text);
  const [tens, ones] = text.split('十');
  return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
}

// Only remove an understood time expression. Leave ambiguous prose intact.
export function inspirationTime(text, reference = new Date()) {
  const relative = { 今天: 0, 明天: 1, 后天: 2 };
  const day = text.match(/今天|明天|后天|(下|本)?(?:周|星期)([一二三四五六日天])/);
  let date = startOfDay(reference);
  if (day?.[2]) {
    const index = '一二三四五六日'.indexOf(day[2].replace('天', '日'));
    date = addDays(startOfWeek(date, { weekStartsOn: 1 }), index);
    if (day[1] === '下' || (!day[1] && date < startOfDay(reference))) date = addDays(date, 7);
  } else if (day) date = addDays(date, relative[day[0]]);
  const time = text.match(/(凌晨|早上|上午|中午|下午|晚上)?\s*(\d{1,2}|[零一二两三四五六七八九十]{1,3})(?:[:：](\d{2})|点(半|\d{1,2}分?|[零一二三四五六七八九十]{1,3}分)?)/);
  let start = null;
  if (time && (time[1] || day || time[3] || time[4] || /^\d+$/.test(time[2]))) {
    let hour = number(time[2]);
    const minute = time[4] === '半' ? 30 : number((time[3] || time[4] || '0').replace('分', ''));
    if ((['下午', '晚上'].includes(time[1]) && hour < 12) || (time[1] === '中午' && hour < 6)) hour += 12;
    if (time[1] === '凌晨' && hour === 12) hour = 0;
    if (hour >= 0 && hour < 24 && minute >= 0 && minute < 60) start = set(date, { hours: hour, minutes: minute });
  }
  const period = !time && day && text.match(/上午|下午|晚上/)?.[0];
  const title = text.replace(day?.[0] || '', '').replace(start ? time[0] : period || '', '').replace(/^[\s，、,：:]+/, '').trim();
  return { date, start, period, title: (title || text).split('\n')[0].slice(0, 200) };
}
