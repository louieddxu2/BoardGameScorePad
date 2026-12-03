import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../db';
import { createMultiplayerLocalStore } from '../features/multiplayer/multiplayerLocalStore';
import { persistMultiplayerCompletion } from '../features/multiplayer/multiplayerPersistence';
import type { GameTemplate, HistoryRecord } from '../types';
import { createTemplateFromHistorySnapshot } from '../utils/historyUtils';
import {
    deleteHistoryRecordWithSnapshot, getHistoryRecord, getHistoryRecords, prepareHistoryWrite,
    putHistoryRecord, writePreparedHistory,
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
