import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../db';
import { createMultiplayerLocalStore } from '../features/multiplayer/multiplayerLocalStore';
import { persistMultiplayerCompletion } from '../features/multiplayer/multiplayerPersistence';
import type { GameTemplate, HistoryRecord } from '../types';
import { createTemplateFromHistorySnapshot, getRecordTemplate } from '../utils/historyUtils';
import {
    deleteHistoryRecordWithSnapshot, getHistoryRecord, getHistoryRecords, getLocalHistoryVersions,
    prepareHistoryReplacement, prepareHistoryWrite, putHistoryRecord, putRestoredHistoryRecord, writePreparedHistory,
} from './historySnapshots';

const board: GameTemplate = {
    id: 'board',
    name: 'Game',
    createdAt: 1,
    columns: [
        { id: 'tree', name: 'Trees', formula: 'a1+next', inputType: 'clicker', isScoring: true,
            quickActions: [{ id: 'one', label: 'One', value: 3 }] },
        { id: 'hill', name: 'Hills', formula: 'a1', inputType: 'keypad', isScoring: true },
    ],
};
const play = (id: string, snapshotTemplate = board): HistoryRecord => ({
    id, templateId: snapshotTemplate.id, gameName: board.name, startTime: 1, endTime: 2,
    players: [], winnerIds: [], snapshotTemplate,
});

beforeEach(async () => {
    const cryptoModule = 'node:crypto';
    const { webcrypto } = await import(/* @vite-ignore */ cryptoModule);
    vi.stubGlobal('crypto', webcrypto);
    await db.open();
});
afterEach(async () => {
    await db.delete();
    vi.unstubAllGlobals();
});

it('shares identical snapshots across concurrent saves and preserves each play’s metadata', async () => {
    const first = { ...board, lastPlayerCount: 2, updatedAt: 3 };
    const second = { columns: board.columns.map(column => ({
        ...column, quickActions: column.quickActions?.map(({ value, label, id }) => ({ value, label, id })),
    })), name: board.name, id: board.id, createdAt: board.createdAt, lastPlayerCount: 4, updatedAt: 9 };
    await Promise.all([putHistoryRecord(play('first', first)), putHistoryRecord(play('second', second))]);

    const [a, b] = await db.history.bulkGet(['first', 'second']);
    expect(a?.snapshotId).toBeTruthy();
    expect(a?.snapshotId).toBe(b?.snapshotId);
    expect(a).not.toHaveProperty('snapshotTemplate');
    expect(await db.historySnapshots.count()).toBe(1);
    expect(await getHistoryRecords()).toEqual([play('first', first), play('second', second)]);
});

it('keeps each play’s own BGG ID while sharing one snapshot', async () => {
    const linked = { ...play('linked', { ...board, bggId: '266192' }), bggId: '266192' };
    await putHistoryRecord(linked);
    await putHistoryRecord(play('unlinked'));

    const [a, b] = await db.history.bulkGet(['linked', 'unlinked']);
    expect(a?.snapshotId).toBe(b?.snapshotId);
    expect(a?.snapshotMetadata?.bggId).toBe('266192');
    expect(await getHistoryRecord('linked')).toEqual(linked);
    expect((await getHistoryRecord('linked'))?.snapshotTemplate?.bggId).toBe('266192');
    expect((await getHistoryRecord('unlinked'))?.snapshotTemplate?.bggId).toBeUndefined();
});

it('shares expansion definitions while restoring each play’s effective columns and the full board', async () => {
    const withExpansion: GameTemplate = {
        ...board,
        scoreboardModes: {
            options: [{ id: 'a', name: 'A' }],
            columns: [{ requiredModeIds: ['a'], column: { ...board.columns[1], id: 'extra', name: 'Extra' } }],
        },
    };
    await putHistoryRecord(play('base', withExpansion));
    await putHistoryRecord({ ...play('expanded', withExpansion), enabledModeIds: ['a'] });

    const [base, expanded] = await db.history.bulkGet(['base', 'expanded']);
    expect(expanded?.snapshotId).toBe(base?.snapshotId);
    expect(await db.historySnapshots.count()).toBe(1);
    expect(getRecordTemplate((await getHistoryRecord('base'))!).columns).toEqual(board.columns);
    const expandedPlay = (await getHistoryRecord('expanded'))!;
    expect(getRecordTemplate(expandedPlay).columns.map(column => column.id)).toEqual(['tree', 'hill', 'extra']);
    expect(createTemplateFromHistorySnapshot(expandedPlay, 'Restored')?.scoreboardModes).toEqual(withExpansion.scoreboardModes);
});

it('saves scoring and ordering changes separately, and reuses the original after reverting', async () => {
    const changed = structuredClone(board);
    changed.columns[0].quickActions![0].value = 5;
    await putHistoryRecord(play('first'));
    await putHistoryRecord(play('edited', changed));
    await putHistoryRecord(play('reordered', { ...board, columns: [...board.columns].reverse() }));
    await putHistoryRecord(play('reverted'));

    const [first, edited, reordered, reverted] = await db.history.bulkGet(['first', 'edited', 'reordered', 'reverted']);
    expect(new Set([first?.snapshotId, edited?.snapshotId, reordered?.snapshotId]).size).toBe(3);
    expect(reverted?.snapshotId).toBe(first?.snapshotId);
    expect(await db.historySnapshots.count()).toBe(3);
    const restored = createTemplateFromHistorySnapshot((await getHistoryRecord('edited'))!, 'Restored');
    expect(restored?.columns).toEqual(changed.columns);
    expect(restored?.id).not.toBe(board.id);
});

it('loads legacy rows and keeps shared snapshots until the last reference is removed', async () => {
    const legacy = play('legacy');
    await db.history.put(legacy);
    await putHistoryRecord(play('first'));
    await putHistoryRecord(play('second'));
    await deleteHistoryRecordWithSnapshot('first');

    expect(await getHistoryRecord('legacy')).toEqual(legacy);
    expect(await getHistoryRecord('second')).toEqual(play('second'));
    expect(await db.historySnapshots.count()).toBe(1);
    await deleteHistoryRecordWithSnapshot('second');
    expect(await db.historySnapshots.count()).toBe(0);
});

it('degrades a play whose snapshot is missing, keeps its reference on edit and repairs it from a backup', async () => {
    await putHistoryRecord(play('damaged'));
    await putHistoryRecord(play('other', { ...board, name: 'Other' }));
    const { snapshotId } = (await db.history.get('damaged'))!;
    await db.historySnapshots.delete(snapshotId!);

    const records = await getHistoryRecords();
    expect(records[0]).toEqual({ ...play('damaged'), snapshotTemplate: undefined, snapshotUnavailable: true });
    expect(records[1].snapshotTemplate?.name).toBe('Other');
    expect([...(await getLocalHistoryVersions()).keys()]).toEqual(['other']);

    await putHistoryRecord({ ...records[0], note: 'kept', updatedAt: 10 });
    const edited = await db.history.get('damaged');
    expect(edited).toMatchObject({ snapshotId, note: 'kept' });
    expect(edited).not.toHaveProperty('snapshotUnavailable');

    // The backup is older than the local note: only its scoreboard is taken.
    await putRestoredHistoryRecord({ ...play('damaged'), updatedAt: 5 });
    expect(await getHistoryRecord('damaged')).toEqual({ ...play('damaged'), note: 'kept', updatedAt: 10 });
    expect((await db.history.get('damaged'))?.snapshotId).toBe(snapshotId);
});

it('takes the backup as a whole when it is newer than the damaged local play', async () => {
    await putHistoryRecord({ ...play('damaged'), note: 'old', updatedAt: 3 });
    await db.historySnapshots.clear();
    await putRestoredHistoryRecord({ ...play('damaged'), note: 'cloud', updatedAt: 8 });
    expect(await getHistoryRecord('damaged')).toEqual({ ...play('damaged'), note: 'cloud', updatedAt: 8 });
});

it('prepares a full replacement with one snapshot per distinct template', async () => {
    const { records, snapshots } = await prepareHistoryReplacement([
        play('a'), play('b'), play('c', { ...board, name: 'Renamed' }), { ...play('d'), snapshotTemplate: undefined },
    ]);
    expect(snapshots).toHaveLength(2);
    expect(records.map(record => record.snapshotId)).toEqual([snapshots[0].id, snapshots[0].id, snapshots[1].id, undefined]);
    expect(records[3]).not.toHaveProperty('snapshotMetadata');
});

it('keeps both templates when a different snapshot already holds the content ID', async () => {
    const prepared = await prepareHistoryWrite(play('first'));
    const other = { ...board, name: 'Different board' };
    // Simulate a hash collision: another template is stored under this play's content ID.
    await db.historySnapshots.add({ ...prepared.snapshot!, template: other });

    await putHistoryRecord(play('first'));
    const stored = await db.history.get('first');
    expect(stored?.snapshotId).not.toBe(prepared.snapshot!.id);
    expect(stored?.snapshotId?.startsWith(prepared.snapshot!.id)).toBe(true);
    expect(await getHistoryRecord('first')).toEqual(play('first'));
    expect((await db.historySnapshots.get(prepared.snapshot!.id))?.template).toEqual(other);
});

it('rolls back both snapshot and record when the surrounding transaction fails', async () => {
    const prepared = await prepareHistoryWrite(play('first'));
    await expect(db.transaction('rw', db.history, db.historySnapshots, async () => {
        await writePreparedHistory(prepared);
        throw new Error('completion failed');
    })).rejects.toThrow('completion failed');
    expect(await db.history.count()).toBe(0);
    expect(await db.historySnapshots.count()).toBe(0);
});

it('reuses the same snapshot when a multiplayer room completes', async () => {
    await putHistoryRecord(play('solo'));
    const session = { id: 'room-play', name: board.name, templateId: board.id, startTime: 1, status: 'active' as const, players: [] };
    await db.sessions.put(session);
    await persistMultiplayerCompletion({
        store: createMultiplayerLocalStore('guest'), roomId: 'room', template: board, session, completedAt: 3,
    });

    expect(await db.historySnapshots.count()).toBe(1);
    expect((await getHistoryRecord(session.id))?.snapshotTemplate).toEqual(board);
    expect(await db.sessions.get(session.id)).toBeUndefined();
});
