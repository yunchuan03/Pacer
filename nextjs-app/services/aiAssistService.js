import { apiRequest, expectApiSuccess } from './http';

export async function requestScheduleTurn(state, useProfile, signal) {
  if (navigator.onLine === false) throw new Error('当前离线，仍可直接调整今天的时间。');
  return expectApiSuccess(apiRequest('/ai-assist/schedule-agent', {
    method: 'POST', signal,
    body: JSON.stringify({ state: JSON.stringify(state), use_profile: useProfile }),
  }), 'AI 暂不可用，原来的建议已保留。');
}

export const requestAIAssistEdit = async ({
  scene,
  fieldLabel = '内容',
  currentValue = '',
  secondaryValue = undefined,
  userInstruction = '',
  context = {},
}) =>
  expectApiSuccess(
    apiRequest('/ai-assist/edit', {
      method: 'POST',
      body: JSON.stringify({
        scene,
        field_label: fieldLabel,
        current_value: currentValue || '',
        secondary_value: secondaryValue === undefined ? null : secondaryValue,
        user_instruction: userInstruction || '',
        context: context || {},
      }),
    }),
    'AI 辅助生成失败'
  );
