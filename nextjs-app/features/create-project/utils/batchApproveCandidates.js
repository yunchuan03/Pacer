import {
  compileIdeaDraftToPlanRequest,
  getIdeaCandidateCreationKey,
  getIdeaCandidateKey,
} from '@/lib/pi-kernel/clientHelpers';
import { generatePlanAndCreateProject } from '@/services/aiProjectService';

/**
 * 顺序批量批准候选项目：逐个调用「AI 生成规划并直接建项」接口，
 * 实时回调进度与单项创建结果，单项失败不中断其余项目的创建。
 */
export async function batchApproveCandidateProjects(
  projects = [],
  {
    userId = 1,
    compileRequest = compileIdeaDraftToPlanRequest,
    createWithPlan = generatePlanAndCreateProject,
    onProgress,
    onItemSuccess,
    onItemError,
  } = {}
) {
  const list = Array.isArray(projects) ? projects.filter(Boolean) : [];
  const total = list.length;
  const succeeded = [];
  const failed = [];

  for (let index = 0; index < total; index += 1) {
    const project = list[index];
    const candidateKey = getIdeaCandidateKey(project, index);
    const title = project.title || project.goal || `候选项目 ${index + 1}`;

    onProgress?.({ current: index + 1, total, candidateKey, title });

    const planRequest = compileRequest(project, { userId });
    if (!planRequest?.goal) {
      const errorMessage = '缺少有效的项目目标，已跳过';
      failed.push({ project, candidateKey, title, error: errorMessage });
      onItemError?.(project, errorMessage, candidateKey);
      continue;
    }

    try {
      const result = await createWithPlan({
        ...planRequest,
        creation_key: getIdeaCandidateCreationKey(project),
      });
      if (result?.error || !result?.data) {
        const errorMessage = result?.error || '创建项目失败';
        failed.push({ project, candidateKey, title, error: errorMessage });
        onItemError?.(project, errorMessage, candidateKey);
        continue;
      }

      succeeded.push({ project, candidateKey, title, createdProject: result.data });
      onItemSuccess?.(project, result.data, candidateKey);
    } catch (error) {
      const errorMessage = error?.message || '创建项目失败';
      failed.push({ project, candidateKey, title, error: errorMessage });
      onItemError?.(project, errorMessage, candidateKey);
    }
  }

  return { total, succeeded, failed };
}

export default batchApproveCandidateProjects;
