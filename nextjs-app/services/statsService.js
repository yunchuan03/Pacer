import { API_BASE_URL, buildBackendHeaders, apiRequest } from './http';

export const getDailyStats = async (startDate, endDate) => {
  const url = new URL(`${API_BASE_URL}/dailystats/`);
  url.searchParams.append('start_date', startDate);
  url.searchParams.append('end_date', endDate);

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: buildBackendHeaders(),
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.detail || '无法从服务器获取数据');
  }

  return response.json();
};

export const recalculateDailyStats = () =>
  apiRequest('/dailystats/calculate?user_id=1', {
    method: 'POST',
  });

