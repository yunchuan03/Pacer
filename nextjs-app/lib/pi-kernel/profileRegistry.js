const getProfileStore = () => {
  if (!globalThis.__piKernelProfiles) {
    globalThis.__piKernelProfiles = new Map();
  }
  return globalThis.__piKernelProfiles;
};

export function registerProfile(profile) {
  if (!profile || typeof profile.id !== 'string' || !profile.id.trim()) {
    throw new Error('注册 Profile 失败：必须提供有效的字符串 id');
  }

  const store = getProfileStore();
  store.set(profile.id, profile);
  return profile;
}

export function getProfile(profileId) {
  if (typeof profileId !== 'string' || !profileId.trim()) {
    return null;
  }
  return getProfileStore().get(profileId) || null;
}

export function listProfiles() {
  return Array.from(getProfileStore().values()).map((profile) => ({
    id: profile.id,
    name: profile.name || profile.id,
    description: profile.description || '',
    capabilities: Array.isArray(profile.capabilities) ? [...profile.capabilities] : [],
  }));
}
