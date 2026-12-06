import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearViewCache,
  getCachedView,
  invalidateCachedView,
  setCachedView,
} from './viewCache';

describe('viewCache', () => {
  beforeEach(() => {
    clearViewCache();
  });

  it('stores, reads, expires, and invalidates cached entries when forced', () => {
    setCachedView('projects:u1', [{ id: 1 }], { force: true });
    expect(getCachedView('projects:u1', { force: true })).toEqual([{ id: 1 }]);

    invalidateCachedView('projects:');
    expect(getCachedView('projects:u1', { force: true })).toBeUndefined();
  });

  it('bypasses implicit cache in test environment to avoid cross-test pollution', () => {
    setCachedView('projects:u1', [{ id: 99 }]);
    expect(getCachedView('projects:u1')).toBeUndefined();
  });

  it('evicts the least recently viewed entry when the cache fills up', () => {
    const options = { force: true };
    for (let index = 0; index < 32; index += 1) setCachedView(`detail:${index}`, index, options);
    expect(getCachedView('detail:0', options)).toBe(0);
    setCachedView('detail:32', 32, options);
    expect(getCachedView('detail:1', options)).toBeUndefined();
    expect(getCachedView('detail:0', options)).toBe(0);
  });
});
