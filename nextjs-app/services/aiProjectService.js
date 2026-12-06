import { apiRequest, DEFAULT_USER_ID, expectApiSuccess } from './http';

const buildPlanRequest = (requestData = {}) => ({
  user_id: requestData.user_id ?? DEFAULT_USER_ID,
  goal: requestData.goal,
  end_date: requestData.end_date,
  priority: requestData.priority || 'medium',
  project_type: (requestData.project_type || 'learning').toLowerCase(),
  daily_hours: requestData.available_hours_per_day || requestData.daily_hours || 2.0,
  current_level: requestData.current_level ?? null,
  preferred_learning_style:
    requestData.learning_style ?? requestData.preferred_learning_style ?? null,
  additional_context: requestData.additional_context ?? requestData.additionalContext ?? null,
});

export const generatePlan = async (requestData) => {
  return expectApiSuccess(apiRequest('/ai_project/generate_plan', {
    method: 'POST',
    body: JSON.stringify(buildPlanRequest(requestData)),
  }), 'AI 规划生成失败');
};

export const revisePlan = async ({ originalRequest, currentPlan, feedback }) => {
  return expectApiSuccess(apiRequest('/ai_project/revise_plan', {
    method: 'POST',
    body: JSON.stringify({
      original_request: buildPlanRequest(originalRequest),
      current_plan: currentPlan,
      feedback,
    }),
  }), 'AI 规划修订失败');
};

export const getAIStatus = async () => apiRequest('/ai_project/status');

export const generatePlanAndCreateProject = async (requestData) =>
  apiRequest('/ai_project/generate-and-create-project', {
    method: 'POST',
    body: JSON.stringify({
      ...buildPlanRequest(requestData),
      creation_key: requestData?.creation_key,
    }),
  });
