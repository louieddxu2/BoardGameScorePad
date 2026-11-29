import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import type { HistoryRecord, SavedListItem } from '../types';
import { applyTitleRenameCascade, findTitleRenameMatch } from './titleRenameCascade';

const game = (id: string, name: string, extra: Partial<SavedListItem> = {}): SavedListItem => ({
  id, name, lastUsed: 500, usageCount: 7, meta: { relations: { players: [{ id: 'p1' }] } }, ...extra,
});

const record = (id: string, templateId: string, gameName: string): HistoryRecord => ({
  id, templateId, gameName, startTime: 1, endTime: 2, updatedAt: 2, players: [], winnerIds: [],
} as unknown as HistoryRecord);

const request = (extra: Partial<Parameters<typeof findTitleRenameMatch>[0]> = {}) => ({
  oldName: 'Old', newName: 'New', templateIds: ['board-1'], ...extra,
});

describe('titleRenameCascade (UX-007)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
  });
  afterEach(() => vi.restoreAllMocks());

  it('finds nothing when no entry or history belongs to the old name/board', async () => {
    await db.savedGames.put(game('other', 'Other'));
    await db.history.put(record('h-other', 'board-2', 'Old'));
    expect(await findTitleRenameMatch(request())).toEqual({ kind: 'none' });
  });

  it('counts history via the templateId index without reading record contents', async () => {
    await db.savedGames.put(game('g1', 'Old'));
    await db.history.bulkPut([record('h1', 'board-1', 'Old'), record('h2', 'board-1', 'Renamed earlier')]);
    const Collection = db.history.toCollection().constructor.prototype;
    const reads = ['toArray', 'each', 'modify', 'filter', 'sortBy'].map(name => vi.spyOn(Collection, name));
    const count = vi.spyOn(Collection, 'count');

    const match = await findTitleRenameMatch(request());

    expect(match).toMatchObject({ kind: 'offer', savedGame: { id: 'g1' }, historyCount: 2 });
    // Collections share one prototype; only calls on the history table matter here.
    const onHistory = (spy: { mock: { contexts: unknown[] } }) =>
      spy.mock.contexts.filter(ctx => (ctx as { _ctx?: { table?: { name?: string } } })._ctx?.table?.name === 'history').length;
    expect(onHistory(count)).toBe(1);
    reads.forEach(spy => expect(onHistory(spy)).toBe(0));
  });

  it('renames the entry and only this board\'s records that still use the old name', async () => {
    await db.savedGames.put(game('g1', 'Old'));
    await db.history.bulkPut([
      record('mine-old', 'board-1', 'Old'),
      record('mine-other', 'board-1', 'Other title'),
      record('other-board', 'board-2', 'Old'),
    ]);

    const result = await applyTitleRenameCascade(request(), 'g1', 'board-1');

    expect(result).toEqual({ renamedSavedGame: true, renamedHistoryCount: 1 });
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'New'));
    const mine = await db.history.get('mine-old');
    expect(mine?.gameName).toBe('New');
    expect(mine?.updatedAt).toBeGreaterThan(2);
    expect((await db.history.get('mine-other'))?.gameName).toBe('Other title');
    expect(await db.history.get('other-board')).toEqual(record('other-board', 'board-2', 'Old'));
  });

  it('counts records of the pre-fork built-in ID and the forked ID', async () => {
    await db.history.bulkPut([record('h1', 'Built-in-x', 'Old'), record('h2', 'fork-1', 'Old')]);
    const match = await findTitleRenameMatch(request({ templateIds: ['Built-in-x', 'fork-1'] }));
    expect(match).toEqual({ kind: 'offer', savedGame: null, historyCount: 2 });
  });

  it('never merges into another entry that already uses the new name', async () => {
    await db.savedGames.bulkPut([game('g1', 'Old'), game('g2', 'new')]);
    await db.history.put(record('h1', 'board-1', 'Old'));

    const match = await findTitleRenameMatch(request());
    expect(match).toMatchObject({ kind: 'linkOnly', savedGame: { id: 'g1' } });

    // The transaction re-checks the name, so a late clash only records the link.
    expect(await applyTitleRenameCascade(request(), 'g1', 'board-1'))
      .toEqual({ renamedSavedGame: false, renamedHistoryCount: 0 });
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'Old', templateId: 'board-1' });
    expect((await db.history.get('h1'))?.gameName).toBe('Old');
  });

  it('does not rename an entry with another BGG ID or a link to another board', async () => {
    await db.savedGames.put(game('g1', 'Old', { bggId: '123' }));
    expect(await findTitleRenameMatch(request({ bggId: '456' }))).toEqual({ kind: 'none' });

    await db.savedGames.put(game('g1', 'Old', { templateId: 'board-9' }));
    expect(await findTitleRenameMatch(request())).toEqual({ kind: 'none' });

    await db.savedGames.put(game('g1', 'Old', { bggId: '456' }));
    expect(await findTitleRenameMatch(request({ bggId: '456' })))
      .toMatchObject({ kind: 'offer', savedGame: { id: 'g1' }, historyCount: 0 });
  });
});
