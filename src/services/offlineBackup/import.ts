import { db } from '../../db';
import { withBackupAccess } from '../backupAccess';
import { DATA_TABLES, PREFERENCE_KEYS, BackupError, type Preferences, type Row, type Progress } from './format';
import { validateOfflineBackup, type ValidatedBackup } from './validate';
import { prepareHistoryReplacement } from '../historySnapshots';
import { multiplayerSessionManager } from '../../features/multiplayer/multiplayerSessionManager';
import type { HistoryRecord, OfflineBackupIssue } from '../../types';

export interface OfflineBackupResult {
  issues: OfflineBackupIssue[];
}

// Device/room identities, cached links and pending network deliveries are never portable.
const TRANSIENT_TABLES = [
  'savedCurrentSession', 'templateShareCache', 'multiplayerRooms', 'multiplayerDevices',
  'multiplayerSequences', 'multiplayerOutbox', 'multiplayerPatchReceipts', 'multiplayerParticipantBindings',
];

function detachCloud(row: Row): Row {
  const { cloudFolderId: _folder, photoCloudIds: _photos, cloudImageId: _image, lastSyncedAt: _synced, ...rest } = row;
  if (rest.snapshotTemplate && typeof rest.snapshotTemplate === 'object' && !Array.isArray(rest.snapshotTemplate)) {
    rest.snapshotTemplate = detachCloud(rest.snapshotTemplate as Row);
  }
  return rest;
}

/** Full replacement, deliberately separate from the cloud restore/merge operation. */
export function importOfflineBackup(blob: Blob, onProgress: Progress = () => {}): Promise<OfflineBackupResult> {
  return withBackupAccess('zip', async () => {
    const backup = await validateOfflineBackup(blob, onProgress);
    onProgress('');
    return applyOfflineBackup(backup);
  });
}

/** Writes a backup that was already validated, e.g. after the user reviewed its summary. */
export async function applyOfflineBackup(backup: ValidatedBackup): Promise<OfflineBackupResult> {
  const result: OfflineBackupResult = { issues: backup.issues };
  if (backup.databaseVersion > db.verno) throw new BackupError('unsupported');
  // Hashing happens before the write transaction, which cannot wait on WebCrypto.
  const history = await prepareHistoryReplacement(
    backup.tables.history.map(row => detachCloud(row) as unknown as HistoryRecord));
  const previous: Preferences = {};
  for (const key of PREFERENCE_KEYS) {
    const value = localStorage.getItem(key);
    if (value !== null) previous[key] = value;
  }
  let preferencesTouched = false;
  try {
    await db.transaction('rw', [
      ...DATA_TABLES.map(name => db.table(name)), ...TRANSIENT_TABLES.map(name => db.table(name)), db.historySnapshots, db.images, db.builtins,
    ], async () => {
      // Only a room running on this page can be left or closed. Stored rooms that are not running,
      // such as one left behind by a game that was deleted, are cleared with the rest of the room state.
      const rooms = await db.multiplayerRooms.filter(room => room.status !== 'completed').toArray();
      if (rooms.some(room => multiplayerSessionManager.get(room.roomId)?.runtime)) throw new BackupError('busy');
      const builtinIds = new Set(await db.builtins.toCollection().primaryKeys());
      backup.tables.templates = backup.tables.templates.filter(row => {
        if (!builtinIds.has(row.id as string)) return true;
        result.issues.push({ path: `templates:${row.id}`, reason: 'invalid', detail: 'built-in ID collision' });
        return false;
      });
      const builtinImages = await db.images.filter(image => image.relatedType === 'template' && builtinIds.has(image.relatedId)).toArray();
      const builtinImageIds = new Set(builtinImages.map(image => image.id));
      // Preserve sessions whose original template was removed too: activation
      // already supplies a virtual template for them (loadSessionActivation).
      // An exception (including quota, unique-index or preference-storage failures)
      // aborts all table clears and puts together, preserving the previous database.
      await db.historySnapshots.clear();
      for (const name of [...DATA_TABLES, ...TRANSIENT_TABLES, 'images']) {
        await db.table(name).clear();
        if (name === 'history') {
          // The tables were just cleared, so each distinct template is written once with no lookups.
          await db.historySnapshots.bulkAdd(history.snapshots);
          await db.history.bulkAdd(history.records);
        } else if (DATA_TABLES.includes(name as typeof DATA_TABLES[number])) {
          await db.table(name).bulkAdd(backup.tables[name as typeof DATA_TABLES[number]].map(detachCloud));
        } else if (name === 'images') await db.images.bulkAdd([
          ...backup.images.filter(image => !builtinImageIds.has(image.id)), ...builtinImages,
        ]);
      }
      preferencesTouched = true;
      for (const key of PREFERENCE_KEYS) {
        const value = backup.preferences[key];
        if (value === undefined) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    });
  } catch (error) {
    if (preferencesTouched) {
      for (const key of PREFERENCE_KEYS) {
        try {
          const value = previous[key];
          if (value === undefined) localStorage.removeItem(key);
          else localStorage.setItem(key, value);
        } catch { /* IndexedDB still rolls back when preference storage is unavailable. */ }
      }
    }
    throw error;
  }
  return result;
}
