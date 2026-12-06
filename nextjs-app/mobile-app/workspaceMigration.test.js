import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { emptyWorkspace, readWorkspaceRevision, transactWorkspace } from './workspace';

it('preserves the revision, saved data and pending changes when upgrading a v1 database', async () => {
  const project = { id: 1, name: '原有项目' };
  const pending = { 'projects/1': { id: 1, table: 'projects', value: project, mutation: 19, version: null } };
  const workspace = { ...emptyWorkspace(), revision: 19, projects: [project], pending };
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('pathwise-device-workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace').put(workspace, 'state');
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });

  expect(await readWorkspaceRevision()).toBe('19');
  expect(await transactWorkspace((db) => db)).toEqual(workspace);
  await transactWorkspace((db) => { db.syncScope = 'workspace'; }, { write: true, trackChanges: false });
  expect(await readWorkspaceRevision()).toBe('20');
});
