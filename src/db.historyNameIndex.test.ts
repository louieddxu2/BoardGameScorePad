import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { ScorePadDatabase } from './db';

const DB_NAME = 'BoardGameScorePadDB';

/** The current schema with the additions since v36 removed. */
const v36Schema = (current: ScorePadDatabase) => Object.fromEntries(current.tables.filter(table => table.name !== 'historySnapshots').map(table => {
  const { primKey, indexes } = table.schema;
  const indexSrc = indexes.map(index => index.src)
    .filter(src => !(table.name === 'history' && (src === 'gameName' || src === 'snapshotId')));
  return [table.name, [primKey.src, ...indexSrc].join(', ')];
}));

describe('history gameName index (v37, UX-012)', () => {
  afterEach(async () => {
    await Dexie.delete(DB_NAME);
  });

  it('declares the gameName index on history', () => {
    const database = new ScorePadDatabase();
    expect(database.verno).toBeGreaterThanOrEqual(37);
    expect(database.history.schema.indexes.map(index => index.name)).toContain('gameName');
    expect(database.history.schema.indexes.map(index => index.name)).toEqual(
      expect.arrayContaining(['templateId', 'startTime', 'endTime', 'updatedAt']),
    );
  });

  it('upgrades a v36 database, keeping its data and indexing existing records by name', async () => {
    const legacy = new Dexie(DB_NAME);
    legacy.version(36).stores(v36Schema(new ScorePadDatabase()));
    await legacy.open();
    expect(legacy.table('history').schema.indexes.map(index => index.name)).not.toContain('gameName');
    await legacy.table('history').bulkPut([
      { id: 'h1', templateId: 'board-1', gameName: 'Catan', startTime: 1, endTime: 2, updatedAt: 2, players: [],
        snapshotTemplate: { id: 'board-1', name: 'Catan', columns: [], createdAt: 1 } },
      { id: 'h2', templateId: 'board-2', gameName: 'Azul', startTime: 3, endTime: 4, updatedAt: 4, players: [] },
    ]);
    await legacy.table('templates').put({ id: 'board-1', name: 'Catan', columns: [], createdAt: 1 });
    await legacy.table('savedGames').put({ id: 'g1', name: 'Catan', lastUsed: 1, usageCount: 2 });
    legacy.close();

    const upgraded = new ScorePadDatabase();
    await upgraded.open();
    expect(upgraded.verno).toBeGreaterThanOrEqual(37);
    const store = upgraded.backendDB().transaction('history', 'readonly').objectStore('history');
    expect(store.indexNames.contains('gameName')).toBe(true);
    expect(await upgraded.history.count()).toBe(2);
    expect((await upgraded.history.get('h1'))?.snapshotTemplate).toMatchObject({ id: 'board-1', name: 'Catan' });
    expect(await upgraded.historySnapshots.count()).toBe(0);
    expect(await upgraded.history.where('gameName').equals('Catan').primaryKeys()).toEqual(['h1']);
    expect(await upgraded.history.where('templateId').equals('board-2').primaryKeys()).toEqual(['h2']);
    expect(await upgraded.templates.get('board-1')).toMatchObject({ name: 'Catan' });
    expect(await upgraded.savedGames.get('g1')).toMatchObject({ name: 'Catan', usageCount: 2 });
    upgraded.close();
  });
});
