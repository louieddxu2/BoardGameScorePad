import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../db';
import type { GameTemplate, HistoryRecord } from '../types';
import { getHistoryRecords } from './historySnapshots';
import { migrateInlineHistorySnapshots, runHistorySnapshotMaintenance } from './historySnapshotMaintenance';

const board: GameTemplate = {
    id: 'board', name: 'Game', createdAt: 1,
    columns: [{ id: 'tree', name: 'Trees', formula: 'a1', inputType: 'keypad', isScoring: true }],
};
const play = (id: string, extra: Partial<GameTemplate> = {}): HistoryRecord => ({
    id, templateId: board.id, gameName: board.name, startTime: 1, endTime: 2,
    players: [], winnerIds: [], snapshotTemplate: { ...board, ...extra },
});

beforeEach(async () => {
    const cryptoModule = 'node:crypto';
    const { webcrypto } = await import(/* @vite-ignore */ cryptoModule);
    vi.stubGlobal('crypto', webcrypto);
    localStorage.clear();
    await db.open();
});
afterEach(async () => {
    await db.delete();
    vi.unstubAllGlobals();
});

it('moves inline snapshots in batches without changing what each play loads', async () => {
    const rows = [play('a', { lastPlayerCount: 2 }), play('b', { bggId: '7' }), play('c', { name: 'Other' }),
        { ...play('d'), snapshotTemplate: undefined }];
    await db.history.bulkPut(rows);

    expect(await migrateInlineHistorySnapshots(2)).toEqual({ converted: 3, deferred: 0 });
    expect(await db.historySnapshots.count()).toBe(2);
    const stored = await db.history.toArray();
    expect(stored.slice(0, 3).every(row => !('snapshotTemplate' in row) && row.snapshotId)).toBe(true);
    expect(await getHistoryRecords()).toEqual(rows);
    expect(await migrateInlineHistorySnapshots()).toEqual({ converted: 0, deferred: 0 });
});

it('runs the migration once, then only sweeps unused snapshots', async () => {
    await db.history.put(play('a'));
    await runHistorySnapshotMaintenance();
    expect(localStorage.getItem('history_snapshot_migration_v38')).toBe('done');
    expect(await db.historySnapshots.count()).toBe(1);

    await db.history.put(play('b')); // Inline rows written after completion wait for a pending mark.
    await db.history.delete('a');
    await runHistorySnapshotMaintenance();
    expect(await db.historySnapshots.count()).toBe(0);
    expect((await db.history.get('b'))?.snapshotTemplate).toEqual(board);
});
