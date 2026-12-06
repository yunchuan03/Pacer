import { apiRequest, DEFAULT_USER_ID, expectApiSuccess } from './http';

export const getOverloadIndex = async (userId, avgDailyHours = 8) =>
  apiRequest('/ai-schedule/overload-index', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      avg_daily_available_hours: avgDailyHours,
    }),
  });

export const createProject = async (projectData) => {
  const requestData = {
    user_id: DEFAULT_USER_ID,
    ...projectData,
  };

  return expectApiSuccess(apiRequest('/projects', {
    method: 'POST',
    body: JSON.stringify(requestData),
  }), '创建项目失败');
};

export const deleteProject = async (projectId) =>
  apiRequest(`/projects/${projectId}`, {
    method: 'DELETE',
  });

export const getProjects = async (userId = DEFAULT_USER_ID, status = null) => {
  const params = new URLSearchParams();
  if (userId) params.append('user_id', userId);
  if (status) params.append('status', status);

  const data = await expectApiSuccess(apiRequest(`/projects/?${params.toString()}`), '获取项目列表失败');
  return Array.isArray(data) ? data : data?.projects || [];
};

export const getProject = async (projectId) => apiRequest(`/projects/${projectId}`);

export const getProjectPhases = async (projectId) => apiRequest(`/projects/${projectId}/phases`);

export const createProjectPhase = async (projectId, payload) =>
  apiRequest(`/projects/${projectId}/phases`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const expandProjectPhase = async (projectId, phaseId, payload = {}) =>
  apiRequest(`/projects/${projectId}/phases/${phaseId}/expand`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const generateNextProjectPhase = async (projectId, payload = {}) =>
  apiRequest(`/projects/${projectId}/phases/generate-next`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const updateProject = async (projectId, projectData) =>
  apiRequest(`/projects/${projectId}`, {
    method: 'PUT',
    body: JSON.stringify(projectData),
  });

export const updateProjectStatus = async (projectId, status) =>
  apiRequest(`/projects/${projectId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
