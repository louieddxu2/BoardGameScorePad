import { db } from '../db';
import type { StoredHistoryRecord } from '../types';
import { prepareHistoryWrite, splitSnapshotTemplate, storePreparedSnapshot, sweepHistorySnapshots } from './historySnapshots';

const MIGRATION_KEY = 'history_snapshot_migration_v38';

const readMigrationDone = () => {
    try { return localStorage.getItem(MIGRATION_KEY) === 'done'; } catch { return false; }
};
const writeMigrationDone = (done: boolean) => {
    try {
        if (done) localStorage.setItem(MIGRATION_KEY, 'done');
        else localStorage.removeItem(MIGRATION_KEY);
    } catch { /* The scan simply runs again next launch. */ }
};

/** Call after bulk writes that store plays with inline snapshots. */
export const markHistorySnapshotMigrationPending = () => writeMigrationDone(false);

const isInline = (record: StoredHistoryRecord) => !record.snapshotId && Array.isArray(record.snapshotTemplate?.columns);
const yieldToBrowser = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * Moves inline snapshots written by earlier versions into the shared table, one batch per
 * transaction in primary-key order. A row edited since its batch was read is left for the
 * next run; only the snapshot fields of a row change.
 */
export async function migrateInlineHistorySnapshots(batchSize = 200): Promise<{ converted: number; deferred: number }> {
    if (!globalThis.crypto?.subtle) return { converted: 0, deferred: 0 };
    let lastId: string | undefined;
    let converted = 0;
    let deferred = 0;
    for (;;) {
        const rows = await (lastId === undefined ? db.history.orderBy(':id') : db.history.where(':id').above(lastId))
            .limit(batchSize).toArray();
        if (!rows.length) return { converted, deferred };
        lastId = rows[rows.length - 1].id;
        const prepared = await Promise.all(rows.filter(isInline).map(prepareHistoryWrite));
        if (prepared.length) {
            converted += await db.transaction('rw', db.history, db.historySnapshots, async () => {
                let count = 0;
                for (const item of prepared) {
                    const current = await db.history.get(item.record.id);
                    if (!current || !isInline(current)) continue;
                    const { metadata, serialized } = splitSnapshotTemplate(current.snapshotTemplate!);
                    if (serialized !== item.serialized) { deferred++; continue; }
                    const snapshotId = await storePreparedSnapshot(item);
                    // Dexie removes a property updated to undefined.
                    await db.history.update(current.id, { snapshotId, snapshotMetadata: metadata, snapshotTemplate: undefined });
                    count++;
                }
                return count;
            });
        }
        await yieldToBrowser();
    }
}

let running: Promise<void> | undefined;

/** Background upkeep after start-up: converts legacy rows once, then removes unused snapshots. */
export function runHistorySnapshotMaintenance(): Promise<void> {
    running ??= (async () => {
        try {
            if (!readMigrationDone()) {
                const { converted, deferred } = await migrateInlineHistorySnapshots();
                if (!deferred) writeMigrationDone(true);
                if (converted) console.info(`Moved ${converted} history snapshots to shared storage`);
            }
            const { removed, missing } = await sweepHistorySnapshots();
            if (removed) console.info(`Removed ${removed} unused history snapshots`);
            if (missing) console.warn(`${missing} history snapshots are missing; restoring from a backup repairs them`);
        } catch (error) {
            console.warn('History snapshot maintenance failed', error);
        } finally {
            running = undefined;
        }
    })();
    return running;
}
