import { expect, it } from 'vitest';
import { inspirationTime } from './inspirationTime';

const friday = new Date('2026-12-18T18:30:00');

it.each([
  ['明天下午三点交样稿', '2026-12-19T15:00:00', '交样稿'],
  ['下周一早上十点半，复盘', '2026-12-21T10:30:00', '复盘'],
  ['取件 后天 14:20', '2026-12-20T14:20:00', '取件'],
])('interprets %s relative to the time it was written', (text, start, title) => {
  expect(inspirationTime(text, friday)).toMatchObject({ title, start: new Date(start) });
});

it('retains an ordinary idea and handles a period without inventing a specific time', () => {
  expect(inspirationTime('一点想法', friday)).toMatchObject({ title: '一点想法', start: null });
  expect(inspirationTime('明天下午整理发票', friday)).toMatchObject({ title: '整理发票', period: '下午', start: null });
});
