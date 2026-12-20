import { apiRequest, expectApiSuccess } from './http';

export async function requestTaskSteps({ title, description, project_name }, step, signal) {
  if (navigator.onLine === false) throw new Error('当前离线，联网后可再试。');
  const task = step ? { step } : {
    title: title.trim().slice(0, 500),
    description: (description || '').trim().slice(0, 8000),
    project_name: (project_name || '').trim().slice(0, 300),
  };
  const data = await expectApiSuccess(apiRequest('/ai-assist/task-steps', {
    method: 'POST', signal, body: JSON.stringify(task),
  }), '暂时没拿到可用的步骤，请重试。');
  const steps = data?.steps;
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > (step ? 3 : 4)
    || steps.some((item) => typeof item !== 'string' || !item.trim() || [...item.trim()].length > 200)) {
    throw new Error('暂时没拿到可用的步骤，请重试。');
  }
  const clean = steps.map((item) => item.trim());
  if (new Set(clean).size !== clean.length || clean.includes(step)) {
    throw new Error('没有拿到更具体的做法，请重试。');
  }
  return clean;
}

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
