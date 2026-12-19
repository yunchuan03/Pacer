import { apiRequest } from './http';

export const getInspirationFragments = (params) =>
  apiRequest('/inspirations', { params, cache: 'no-store' });

export const captureInspirationFragment = (content) =>
  apiRequest('/inspirations', {
    method: 'POST',
    body: JSON.stringify({ content }),
  });

export const updateInspirationFragment = (id, changes, updatedAt) =>
  apiRequest(`/inspirations/${id}`, {
    method: 'PATCH',
    params: { expected_updated_at: updatedAt },
    body: JSON.stringify(changes),
  });

export const organizeInspirationFragment = updateInspirationFragment;

export const deleteInspirationFragment = (id, updatedAt) =>
  apiRequest(`/inspirations/${id}`, { method: 'DELETE', params: { expected_updated_at: updatedAt } });

export const organizeInboxFragments = (limit = 5) =>
  apiRequest('/inspirations/organize-inbox', {
    method: 'POST',
    body: JSON.stringify({ limit }),
  });
