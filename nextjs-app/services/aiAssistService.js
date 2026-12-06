import { apiRequest, expectApiSuccess } from './http';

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
