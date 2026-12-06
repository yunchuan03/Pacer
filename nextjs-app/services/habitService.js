import { apiRequest, DEFAULT_USER_ID } from './http';

export const getHabits = async (userId = DEFAULT_USER_ID) => apiRequest(`/habits/user/${userId}`);

export const createHabit = async (habitData) =>
  apiRequest('/habits/', {
    method: 'POST',
    body: JSON.stringify({
      ...habitData,
      user_id: DEFAULT_USER_ID,
    }),
  });

export const updateHabit = async (habitId, habitData) =>
  apiRequest(`/habits/${habitId}`, {
    method: 'PUT',
    body: JSON.stringify(habitData),
  });

export const deleteHabit = async (habitId) =>
  apiRequest(`/habits/${habitId}`, {
    method: 'DELETE',
  });

