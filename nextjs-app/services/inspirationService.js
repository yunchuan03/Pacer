import { apiRequest } from './http';

export const getInspirationFragments = (params) =>
  apiRequest('/inspirations', { params, cache: 'no-store' });

export const captureInspirationFragment = (content) =>
  apiRequest('/inspirations', {
    method: 'POST',
    body: JSON.stringify({ content }),
  });

export const organizeInspirationFragment = (id, changes) =>
  apiRequest(`/inspirations/${id}`, { method: 'PATCH', body: JSON.stringify(changes) });

export const organizeInboxFragments = (limit = 5) =>
  apiRequest('/inspirations/organize-inbox', {
    method: 'POST',
    body: JSON.stringify({ limit }),
  });
