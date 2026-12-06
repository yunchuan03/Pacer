import { registerProfile, getProfile, listProfiles } from './profileRegistry.js';
import { planClarifierProfile } from './profiles/planClarifierProfile.js';
import { desktopPetProfile } from './profiles/desktopPetProfile.js';
import { ideaTriageProfile } from './profiles/ideaTriageProfile.js';

if (!getProfile(planClarifierProfile.id)) {
  registerProfile(planClarifierProfile);
}
if (!getProfile(desktopPetProfile.id)) {
  registerProfile(desktopPetProfile);
}
if (!getProfile(ideaTriageProfile.id)) {
  registerProfile(ideaTriageProfile);
}

export {
  PiKernelError,
  abortPiSession,
  cleanupExpiredSessions,
  createPiSession,
  deletePiSession,
  getPiSessionSnapshot,
  runPiSessionTurn,
  updatePiSessionProfileState,
} from './sessionManager.js';

export { registerProfile, getProfile, listProfiles } from './profileRegistry.js';
export { LOAD_SKILL_TOOL_NAME, createSkillRuntime } from './skills/skillRegistry.js';
export {
  buildPiModelFromConfig,
  getBackendBaseUrl,
  normalizeBaseUrl,
  resolveActiveModelConfig,
  resolveApiType,
} from './configResolver.js';
export {
  compileIdeaDraftToGoalForm,
  compileIdeaDraftToPlanRequest,
  compilePlanBriefToRequestFields,
  createInitialIdeaTriageState,
  createInitialPlanClarifierState,
} from './clientHelpers.js';
export { planClarifierProfile } from './profiles/planClarifierProfile.js';
export { desktopPetProfile } from './profiles/desktopPetProfile.js';
export { ideaTriageProfile } from './profiles/ideaTriageProfile.js';
