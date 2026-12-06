import { apiRequest, expectApiSuccess } from './http';

export const updateTaskStatus = async (taskId, status) =>
  apiRequest(`/tasks/${taskId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });

export const createTask = async (taskData) =>
  apiRequest('/tasks', {
    method: 'POST',
    body: JSON.stringify(taskData),
  });

export const getTasks = async (paramsInput = {}, status = null) => {
  const projectId =
    typeof paramsInput === 'object' && paramsInput !== null && Object.prototype.hasOwnProperty.call(paramsInput, 'project_id')
      ? paramsInput.project_id
      : paramsInput;

  if (!projectId) {
    throw new Error('项目ID是必需的');
  }

  const params = new URLSearchParams();
  if (status) params.append('status', status);
  const queryString = params.toString();
  const url = `/projects/${projectId}/tasks${queryString ? `?${queryString}` : ''}`;

  return expectApiSuccess(apiRequest(url), '获取任务列表失败');
};

export const getTask = async (taskId) => apiRequest(`/tasks/${taskId}`);

export const updateTask = async (taskId, taskData) =>
  apiRequest(`/tasks/${taskId}`, {
    method: 'PUT',
    body: JSON.stringify(taskData),
  });

export const updateTaskLaunchLink = (taskId, launchLink) =>
  apiRequest(`/tasks/${taskId}/launch-link`, {
    method: 'PUT',
    body: JSON.stringify(launchLink ?? { url: null, fallback_url: null }),
  });

export const deleteTask = async (taskId) =>
  apiRequest(`/tasks/${taskId}`, {
    method: 'DELETE',
  });
