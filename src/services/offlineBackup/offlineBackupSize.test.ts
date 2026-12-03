import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { db } from '../../db';
import { exportOfflineBackup } from './export';
import { importOfflineBackup } from './import';
import type { GameTemplate, HistoryRecord } from '../../types';
import { analyzeDatabaseTables } from '../../utils/databaseSizeStats';
import { putHistoryRecord } from '../historySnapshots';
import { generateId } from '../../utils/idGenerator';

vi.mock('../../db', async () => {
  const { default: Dexie } = await import('dexie');
  const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
  Dexie.dependencies.indexedDB = indexedDB;
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  const { ScorePadDatabase } = await vi.importActual<typeof import('../../db')>('../../db');
  return { db: new ScorePadDatabase() };
});

// Three boards played 20 times each, close to how a real history accumulates.
const boards: GameTemplate[] = [0, 1, 2].map(n => ({
  id: `board${n}`, name: `Game ${n}`, createdAt: 1, updatedAt: 5,
  columns: Array.from({ length: 10 }, (_, i) => ({
    id: `c${i}`, name: `Category ${i}`, formula: 'a1', inputType: 'keypad' as const, isScoring: true, color: '#336699',
  })),
}));
const plays: HistoryRecord[] = Array.from({ length: 60 }, (_, i) => {
  const board = boards[i % 3];
  return {
    id: `play${i}`, templateId: board.id, gameName: board.name, startTime: i, endTime: i + 1, updatedAt: i + 1,
    players: [1, 2, 3].map(p => ({ id: `p${p}`, name: `Player ${p}`, color: '#ffffff', scores: {}, totalScore: p * i })),
    winnerIds: ['p3'], snapshotTemplate: { ...board, lastPlayerCount: 3 },
  };
});

/** What the database inspector shows: total, plus the two history tables. */
const measure = async () => {
  const stats = await analyzeDatabaseTables((db as any).tables);
  const size = (name: string) => stats.find(stat => stat.name === name)?.size ?? 0;
  return { total: stats.reduce((sum, stat) => sum + stat.size, 0), history: size('history'), snapshots: size('historySnapshots') };
};
const roundTrip = async () => {
  const before = await measure();
  await importOfflineBackup(await exportOfflineBackup());
  return { before, after: await measure() };
};

beforeEach(async () => {
  const cryptoModule = 'node:crypto';
  const bufferModule = 'node:buffer';
  const { webcrypto } = await import(/* @vite-ignore */ cryptoModule);
  const { Blob } = await import(/* @vite-ignore */ bufferModule);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('Blob', Blob);
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); }, removeItem: (key: string) => { values.delete(key); } });
  for (const table of db.tables) await table.clear();
});
afterEach(() => vi.unstubAllGlobals());

it('shrinks plays stored inline by earlier versions after a ZIP round trip', async () => {
  await db.history.bulkPut(plays);
  const { before, after } = await roundTrip();
  console.log('inline (pre-v38)', JSON.stringify({ before, after }));
  expect(before.snapshots).toBe(0);
  expect(after.snapshots).toBeGreaterThan(0);
  expect(after.total).toBeLessThan(before.total / 2);
});

it('changes the size of shared snapshots saved with random IDs only slightly', async () => {
  for (const play of plays) await putHistoryRecord(play);
  // Rows written by d54984a used short random snapshot IDs.
  await db.transaction('rw', db.history, db.historySnapshots, async () => {
    for (const snapshot of await db.historySnapshots.toArray()) {
      const id = generateId();
      await db.historySnapshots.delete(snapshot.id);
      await db.historySnapshots.add({ ...snapshot, id });
      await db.history.where('snapshotId').equals(snapshot.id).modify({ snapshotId: id });
    }
  });
  const { before, after } = await roundTrip();
  console.log('random IDs (d54984a)', JSON.stringify({ before, after }));
  // Content IDs are 32 characters, slightly shorter than the 36-character UUIDs they replace.
  expect(after.total).toBeLessThanOrEqual(before.total);
  expect(after.total).toBeGreaterThan(before.total * 0.98);
});

it('keeps the size identical when snapshots already use content IDs', async () => {
  for (const play of plays) await putHistoryRecord(play);
  const { before, after } = await roundTrip();
  console.log('content IDs (current)', JSON.stringify({ before, after }));
  expect(after).toEqual(before);
});
