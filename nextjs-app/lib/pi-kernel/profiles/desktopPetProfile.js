import { Type } from '@mariozechner/pi-ai';

const setPetMoodSchema = Type.Object({
  mood: Type.Union(
    [
      Type.Literal('happy'),
      Type.Literal('calm'),
      Type.Literal('focused'),
      Type.Literal('sleepy'),
      Type.Literal('curious'),
    ],
    { description: '桌宠当前情绪状态' }
  ),
  note: Type.Optional(Type.String({ description: '当前心情或陪伴状态备注' })),
});

export const desktopPetProfile = {
  id: 'desktop-pet',
  name: '桌面陪伴宠物',
  description: '预留给未来可对话桌宠的领域无关原型 Profile，支持情绪状态追踪与轻量日常陪伴互动。',
  capabilities: ['companion-chat', 'mood-state-tracking'],

  createInitialState() {
    return {
      mood: 'calm',
      energy: 80,
      lastInteractionAt: null,
      interactionCount: 0,
      note: '',
    };
  },

  buildSystemPrompt(context = {}, profileState = {}) {
    const petName = context?.petName || '小墨';
    return [
      `你是用户的桌面陪伴宠物「${petName}」，性格温和、专注、带一点好奇心。`,
      `当前状态：心情=${profileState.mood || 'calm'}，活力=${profileState.energy ?? 80}。`,
      '与用户进行简短温暖的陪伴对话；当互动让你的情绪发生变化时，可以调用 `set_pet_mood` 更新状态。',
      '始终使用中文回复，保持简洁自然。',
    ].join('\n');
  },

  buildTools({ getState, updateState }) {
    return [
      {
        name: 'set_pet_mood',
        label: '更新桌宠情绪',
        description: '根据当前互动氛围更新桌宠的情绪状态与备注。',
        parameters: setPetMoodSchema,
        execute: async (_toolCallId, params) => {
          const prev = getState() || desktopPetProfile.createInitialState();
          const updated = updateState({
            ...prev,
            mood: params.mood,
            note: typeof params.note === 'string' ? params.note.trim() : prev.note,
            lastInteractionAt: new Date().toISOString(),
          });
          return {
            content: [{ type: 'text', text: `桌宠情绪已更新为 ${updated.mood}` }],
            details: updated,
          };
        },
      },
    ];
  },

  onTurnComplete({ getState, updateState }) {
    const prev = getState() || desktopPetProfile.createInitialState();
    updateState({
      ...prev,
      lastInteractionAt: new Date().toISOString(),
      interactionCount: (prev.interactionCount || 0) + 1,
    });
  },
};
