import Dexie from 'dexie';
import { db } from '../db';
import type { HistoryRecord, HistorySnapshotMetadata, HistoryTemplateSnapshot, StoredHistoryRecord } from '../types';
import { generateId } from '../utils/idGenerator';

export type PreparedHistory = {
    record: StoredHistoryRecord;
    snapshot?: HistoryTemplateSnapshot;
    serialized?: string;
    /** The caller had no template because the stored snapshot is missing: keep the stored reference. */
    preserveSnapshot?: boolean;
};

/** Thrown where a record whose snapshot is missing would otherwise overwrite a complete copy. */
export class HistorySnapshotUnavailableError extends Error {
    constructor(recordId: string) {
        super(`History snapshot unavailable for record ${recordId}`);
        this.name = 'HistorySnapshotUnavailableError';
    }
}

export function serializeTemplate(template: HistoryTemplateSnapshot['template']): string {
    return JSON.stringify(template, (_key, value) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
    });
}

/** Per-play fields stay on the history row; the rest is shared between plays. */
export function splitSnapshotTemplate(snapshotTemplate: NonNullable<HistoryRecord['snapshotTemplate']>) {
    const { bggId, updatedAt, lastSyncedAt, lastPlayerCount, ...template } = snapshotTemplate;
    const metadata: HistorySnapshotMetadata = { bggId, updatedAt, lastSyncedAt, lastPlayerCount };
    return { metadata, serialized: serializeTemplate(template) };
}

/** Snapshot IDs are derived from content, so rewriting a play recreates a lost snapshot under the same ID. */
export const snapshotContentId = (templateId: string, hash: string) => `${templateId}:${hash}`;

export async function prepareHistoryWrite(record: HistoryRecord): Promise<PreparedHistory> {
    const { snapshotTemplate, snapshotId: _id, snapshotMetadata: _metadata, snapshotUnavailable, ...fields } = record as StoredHistoryRecord;
    if (snapshotUnavailable && snapshotTemplate === undefined) return { record: fields, preserveSnapshot: true };
    // Keep legacy placeholder snapshots and writes from non-secure origins inline.
    if (!Array.isArray(snapshotTemplate?.columns) || !globalThis.crypto?.subtle) {
        return { record: snapshotTemplate === undefined ? fields : { ...fields, snapshotTemplate } };
    }

    const { metadata, serialized } = splitSnapshotTemplate(snapshotTemplate);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
    const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    return {
        record: { ...fields, snapshotMetadata: metadata },
        snapshot: { id: snapshotContentId(record.templateId, hash), templateId: record.templateId, hash, template: JSON.parse(serialized) },
        serialized,
    };
}

/** Call within a write transaction spanning history and historySnapshots. */
export async function storePreparedSnapshot({ snapshot, serialized }: PreparedHistory): Promise<string | undefined> {
    if (!snapshot) return undefined;
    const byContent = await db.historySnapshots.get(snapshot.id);
    if (!byContent) {
        // Rows written before content-derived IDs used random IDs.
        const legacy = await db.historySnapshots.where('[templateId+hash]')
            .equals([snapshot.templateId, snapshot.hash])
            .filter(row => serializeTemplate(row.template) === serialized)
            .first();
        if (legacy) return legacy.id;
        await db.historySnapshots.add(snapshot);
        return snapshot.id;
    }
    if (serializeTemplate(byContent.template) === serialized) return byContent.id;
    const id = `${snapshot.id}:${generateId()}`; // SHA-256 collision: keep both templates intact.
    await db.historySnapshots.add({ ...snapshot, id });
    return id;
}

/**
 * Call within a write transaction spanning history and historySnapshots.
 * Unreferenced snapshots are removed later by sweepHistorySnapshots, never inline.
 */
export async function writePreparedHistory(prepared: PreparedHistory): Promise<void> {
    if (prepared.preserveSnapshot) {
        const previous = await db.history.get(prepared.record.id);
        await db.history.put(previous?.snapshotId
            ? { ...prepared.record, snapshotId: previous.snapshotId, snapshotMetadata: previous.snapshotMetadata }
            : prepared.record);
        return;
    }
    const snapshotId = await storePreparedSnapshot(prepared);
    await db.history.put(snapshotId ? { ...prepared.record, snapshotId } : prepared.record);
}

export async function putHistoryRecord(record: HistoryRecord): Promise<void> {
    const prepared = Dexie.currentTransaction
        ? await Dexie.waitFor(prepareHistoryWrite(record))
        : await prepareHistoryWrite(record);
    await db.transaction('rw', db.history, db.historySnapshots, () => writePreparedHistory(prepared));
}

const recordVersion = (record: HistoryRecord) => record.updatedAt || record.endTime || 0;

/**
 * Writes a play restored from a backup. When the local copy is newer but has lost its
 * snapshot, only the backup's scoreboard is taken, so newer local edits are kept.
 */
export async function putRestoredHistoryRecord(incoming: HistoryRecord): Promise<void> {
    const prepared = await prepareHistoryWrite(incoming);
    await db.transaction('rw', db.history, db.historySnapshots, async () => {
        const local = await db.history.get(incoming.id);
        const localMissing = !!local?.snapshotId && !await db.historySnapshots.get(local.snapshotId);
        if (local && localMissing && prepared.snapshot && recordVersion(local) > recordVersion(incoming)) {
            const { snapshotId: _id, snapshotMetadata, snapshotTemplate: _inline, ...fields } = local;
            const snapshotId = await storePreparedSnapshot(prepared);
            await db.history.put({ ...fields, snapshotMetadata: snapshotMetadata ?? prepared.record.snapshotMetadata, snapshotId });
            return;
        }
        await writePreparedHistory(prepared);
    });
}

/**
 * Bulk lookup preserves input order and also accepts the inline rows used by older versions.
 * A missing snapshot degrades that play instead of failing the whole read.
 */
export async function resolveHistorySnapshots(records: readonly StoredHistoryRecord[]): Promise<HistoryRecord[]> {
    const ids = [...new Set(records.flatMap(record => record.snapshotId ? [record.snapshotId] : []))];
    if (!ids.length) return [...records];
    const snapshots = await db.historySnapshots.bulkGet(ids);
    const byId = new Map(snapshots.filter(snapshot => snapshot !== undefined).map(snapshot => [snapshot.id, snapshot]));
    return records.map(({ snapshotId, snapshotMetadata, ...record }) => {
        if (!snapshotId) return record;
        const snapshot = byId.get(snapshotId);
        if (!snapshot) {
            console.warn(`Missing history snapshot ${snapshotId} for record ${record.id}`);
            return { ...record, snapshotUnavailable: true };
        }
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

/**
 * Record ID -> version, read without loading snapshots, for restore comparisons.
 * Plays whose snapshot is missing are left out so a restore downloads their backup.
 */
export function getLocalHistoryVersions(): Promise<Map<string, number>> {
    return db.transaction('r', db.history, db.historySnapshots, async () => {
        const present = new Set(await db.historySnapshots.toCollection().primaryKeys());
        const versions = new Map<string, number>();
        await db.history.each(record => {
            if (!record.snapshotId || present.has(record.snapshotId)) versions.set(record.id, recordVersion(record));
        });
        return versions;
    });
}

/** Prepares portable rows for a full replacement, storing each distinct template once. */
export async function prepareHistoryReplacement(rows: readonly HistoryRecord[], chunkSize = 200) {
    const snapshots = new Map<string, { snapshot: HistoryTemplateSnapshot; serialized: string }>();
    const records: StoredHistoryRecord[] = [];
    for (let offset = 0; offset < rows.length; offset += chunkSize) {
        const prepared = await Promise.all(rows.slice(offset, offset + chunkSize).map(prepareHistoryWrite));
        for (const { record, snapshot, serialized } of prepared) {
            if (!snapshot || serialized === undefined) { records.push(record); continue; }
            let id = snapshot.id;
            const seen = snapshots.get(id);
            if (seen && seen.serialized !== serialized) id = `${id}:${generateId()}`;
            if (!seen || id !== snapshot.id) snapshots.set(id, { snapshot: { ...snapshot, id }, serialized });
            records.push({ ...record, snapshotId: id });
        }
    }
    return { records, snapshots: [...snapshots.values()].map(entry => entry.snapshot) };
}

/** Removes snapshots no play references, and reports references whose snapshot is gone. */
export function sweepHistorySnapshots(): Promise<{ removed: number; missing: number }> {
    return db.transaction('rw', db.history, db.historySnapshots, async () => {
        const referenced = new Set((await db.history.orderBy('snapshotId').uniqueKeys()) as string[]);
        const stored = (await db.historySnapshots.toCollection().primaryKeys()) as string[];
        const orphans = stored.filter(id => !referenced.has(id));
        if (orphans.length) await db.historySnapshots.bulkDelete(orphans);
        const present = new Set(stored);
        return { removed: orphans.length, missing: [...referenced].filter(id => !present.has(id)).length };
    });
}
