export const workspaceTables = ['projects', 'phases', 'tasks', 'subtasks', 'events', 'habits', 'inspirations'];
const savedWorkspaceFormat = 'pathwise-saved-workspace-v1';
export const emptyWorkspace = () => ({
  ...Object.fromEntries(workspaceTables.map((table) => [table, []])),
  preferences: null,
  revision: 0,
  pending: {},
  versions: {},
  syncScope: null,
  conflicts: [],
  conflictRecords: {},
});

let opening;
function openDatabase() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('pathwise-device-workspace', 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore('workspace');
      } else {
        const store = request.transaction.objectStore('workspace');
        const state = store.get('state');
        state.onsuccess = () => store.put(state.result?.revision ?? 0, 'revision');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

export async function readWorkspaceRevision() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspace').objectStore('workspace').get('revision');
    request.onsuccess = () => resolve(String(request.result ?? 0));
    request.onerror = () => reject(request.error);
  });
}

// Tracked writes record each changed row or deletion in the same IndexedDB commit.
export async function transactWorkspace(operation, { write = false, trackChanges = write, shouldCommit } = {}) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('workspace', write ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('workspace');
    const load = store.get('state');
    let result;
    let failure;
    let committed = false;
    load.onsuccess = () => {
      const workspace = load.result ?? emptyWorkspace();
      try {
        result = operation(workspace, (table, id, value) => {
          if (trackChanges) queueChange(workspace, table, id, value, workspace.revision + 1);
        });
        if (write && (!shouldCommit || shouldCommit(result))) {
          workspace.revision += 1;
          store.put(workspace, 'state');
          store.put(workspace.revision, 'revision');
          committed = true;
        }
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => {
      resolve(result);
      if (committed && trackChanges) window.dispatchEvent(new Event('pathwise:workspace-saved'));
    };
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('无法保存到本机'));
  });
}

function queueChange(workspace, table, id, value, mutation) {
  const key = `${table}/${id}`;
  // A pull may have seen a newer cloud row while this edit was still queued.
  // Only an acknowledgement or an explicit conflict resolution can rebase it.
  const version = workspace.pending[key] ? workspace.pending[key].version : workspace.versions[key] ?? null;
  workspace.pending[key] = { table, id, value, version, mutation };
}

function recordWorkspaceRows(db, recordChange) {
  for (const table of workspaceTables) {
    for (const row of db[table]) recordChange(table, row.id, row);
  }
  if (db.preferences) recordChange('preferences', 1, { ...db.preferences, id: 1 });
}

export async function prepareDeviceSyncWorkspace(scope) {
  return transactWorkspace((db) => {
    if (db.syncScope === scope) return;
    const hasRecords = db.preferences || workspaceTables.some((table) => db[table].length) || Object.keys(db.pending).length;
    if (db.syncScope && hasRecords) {
      throw new Error('此手机已保留另一个云端工作区的数据。切换项目或账号需要空工作区。');
    }
    // A new transport has its own version identifiers. Reconcile all retained rows on first contact.
    db.syncScope = scope;
    db.versions = {};
    db.conflicts = [];
    db.conflictRecords = {};
    for (const operation of Object.values(db.pending)) operation.version = null;
    recordWorkspaceRows(db, (table, id, value) => queueChange(db, table, id, value, db.revision + 1));
  }, { write: true, trackChanges: false });
}

export function newLocalId(rows) {
  let id;
  do {
    // Keep Android-generated IDs within PostgreSQL INTEGER, away from server sequences.
    id = 1_000_000_000 + crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000_000;
  } while (rows.some((row) => row.id === id));
  return id;
}

function validateSavedRecords(records) {
  for (const table of [...workspaceTables, 'preferences']) {
    if (!Array.isArray(records[table]) || records[table].some((row) =>
      !row || !Number.isSafeInteger(row.id) || row.id < 1 || row.id > 2_147_483_647
    ) || new Set(records[table].map((row) => row.id)).size !== records[table].length) {
      throw new Error('工作区文件中的记录不完整');
    }
  }
}

export function exportSavedWorkspace() {
  return transactWorkspace((db) => {
    const records = Object.fromEntries(workspaceTables.map((table) => [table, db[table]]));
    records.preferences = db.preferences ? [{ ...db.preferences, id: db.preferences.id ?? 1 }] : [];
    validateSavedRecords(records);
    return {
      format: savedWorkspaceFormat,
      exported_at: new Date().toISOString(),
      records,
    };
  });
}

export async function importSavedWorkspace(snapshot) {
  const records = snapshot?.records;
  if (snapshot?.format !== savedWorkspaceFormat || !records) {
    throw new Error('不是有效的工作区备份文件');
  }
  validateSavedRecords(records);
  return transactWorkspace((db, recordChange) => {
    if (db.preferences || workspaceTables.some((table) => db[table].length) || Object.keys(db.pending).length) {
      throw new Error('本机已有记录，请在空工作区导入，避免覆盖');
    }
    for (const table of workspaceTables) db[table] = records[table];
    db.preferences = records.preferences[0] ?? null;
    recordWorkspaceRows(db, recordChange);
  }, { write: true });
}
