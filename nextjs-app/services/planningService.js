import { apiRequest } from './http';

export const getProjectTimeline = async (days = 14) =>
  apiRequest('/planning/project-timeline', {
    method: 'GET',
    params: { days },
  });

