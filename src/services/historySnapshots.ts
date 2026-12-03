import Dexie from 'dexie';
import { db } from '../db';
import type { HistoryRecord, HistoryTemplateSnapshot, StoredHistoryRecord } from '../types';
import { generateId } from '../utils/idGenerator';

type PreparedHistory = {
    record: StoredHistoryRecord;
    snapshot?: Omit<HistoryTemplateSnapshot, 'id'>;
    serialized?: string;
};

function serializeTemplate(template: HistoryTemplateSnapshot['template']): string {
    return JSON.stringify(template, (_key, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
    });
}

export async function prepareHistoryWrite(record: HistoryRecord): Promise<PreparedHistory> {
    const { snapshotTemplate, snapshotId: _id, snapshotMetadata: _metadata, ...fields } = record as StoredHistoryRecord;
    // Keep legacy placeholder snapshots and writes from non-secure origins inline.
    if (!Array.isArray(snapshotTemplate?.columns) || !globalThis.crypto?.subtle) {
        return { record: snapshotTemplate === undefined ? fields : { ...fields, snapshotTemplate } };
    }

    const { bggId, updatedAt, lastSyncedAt, lastPlayerCount, ...template } = snapshotTemplate;
    const serialized = serializeTemplate(template);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
    const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    return {
        record: { ...fields, snapshotMetadata: { bggId, updatedAt, lastSyncedAt, lastPlayerCount } },
        snapshot: { templateId: record.templateId, hash, template: JSON.parse(serialized) },
        serialized,
    };
}

async function findOrStoreSnapshot({ snapshot, serialized }: PreparedHistory): Promise<string | undefined> {
    if (!snapshot) return undefined;
    const existing = await db.historySnapshots.where('[templateId+hash]')
        .equals([snapshot.templateId, snapshot.hash])
        .filter(row => serializeTemplate(row.template) === serialized)
        .first();
    if (existing) return existing.id;
    const id = generateId();
    await db.historySnapshots.add({ ...snapshot, id });
    return id;
}

async function removeUnusedSnapshot(id: string) {
    if (!await db.history.where('snapshotId').equals(id).count()) await db.historySnapshots.delete(id);
}

/** Call within a write transaction spanning history and historySnapshots. */
export async function writePreparedHistory(prepared: PreparedHistory): Promise<void> {
    const previous = await db.history.get(prepared.record.id);
    const snapshotId = await findOrStoreSnapshot(prepared);
    await db.history.put(snapshotId ? { ...prepared.record, snapshotId } : prepared.record);
    if (previous?.snapshotId && previous.snapshotId !== snapshotId) await removeUnusedSnapshot(previous.snapshotId);
}

export async function putHistoryRecord(record: HistoryRecord): Promise<void> {
    const prepared = Dexie.currentTransaction
        ? await Dexie.waitFor(prepareHistoryWrite(record))
        : await prepareHistoryWrite(record);
    await db.transaction('rw', db.history, db.historySnapshots, () => writePreparedHistory(prepared));
}

export function deleteHistoryRecordWithSnapshot(id: string): Promise<void> {
    return db.transaction('rw', db.history, db.historySnapshots, async () => {
        const previous = await db.history.get(id);
        await db.history.delete(id);
        if (previous?.snapshotId) await removeUnusedSnapshot(previous.snapshotId);
    });
}

/** Bulk lookup preserves input order and also accepts the inline rows used by older versions. */
export async function resolveHistorySnapshots(records: readonly StoredHistoryRecord[]): Promise<HistoryRecord[]> {
    const ids = [...new Set(records.flatMap(record => record.snapshotId ? [record.snapshotId] : []))];
    if (!ids.length) return [...records];
    const snapshots = await db.historySnapshots.bulkGet(ids);
    const byId = new Map(snapshots.filter(snapshot => snapshot !== undefined).map(snapshot => [snapshot.id, snapshot]));
    return records.map(({ snapshotId, snapshotMetadata, ...record }) => {
        if (!snapshotId) return record;
        const snapshot = byId.get(snapshotId);
        if (!snapshot) throw new Error(`Missing history snapshot ${snapshotId} for record ${record.id}`);
        return { ...record, snapshotTemplate: { ...snapshot.template, ...snapshotMetadata } };
    });
}

export function getHistoryRecord(id: string): Promise<HistoryRecord | undefined> {
    return db.transaction('r', db.history, db.historySnapshots, async () => {
        const stored = await db.history.get(id);
        if (stored) return (await resolveHistorySnapshots([stored]))[0];
    });
}

export function getHistoryRecords(): Promise<HistoryRecord[]> {
    return db.transaction('r', db.history, db.historySnapshots, async () =>
        resolveHistorySnapshots(await db.history.toArray()));
}
