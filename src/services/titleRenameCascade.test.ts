import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import type { HistoryRecord, SavedListItem } from '../types';
import { applyTitleRenameCascade, findTitleRenameMatch, resolveBoardTemplateIds, settleBoardLinks } from './titleRenameCascade';

const game = (id: string, name: string, extra: Partial<SavedListItem> = {}): SavedListItem => ({
  id, name, lastUsed: 500, usageCount: 7, meta: { relations: { players: [{ id: 'p1' }] } }, ...extra,
});

const record = (id: string, templateId: string, gameName: string): HistoryRecord => ({
  id, templateId, gameName, startTime: 1, endTime: 2, updatedAt: 2, players: [], winnerIds: [],
} as unknown as HistoryRecord);

const request = (extra: Partial<Parameters<typeof findTitleRenameMatch>[0]> = {}) => ({
  oldName: 'Old', newName: 'New', templateIds: ['board-1'], ...extra,
});

describe('titleRenameCascade (UX-007, UX-009, UX-011)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
  });
  afterEach(() => vi.restoreAllMocks());

  const none = { savedGame: null, renameSavedGame: false, historyCount: 0 };

  it("finds nothing when no entry or history belongs to the old name/board", async () => {
    await db.savedGames.put(game('other', 'Other'));
    await db.history.put(record('h-other', 'board-2', 'Old'));
    expect(await findTitleRenameMatch(request())).toEqual(none);
  });

  it("counts only this board's records that still use the old name, via the templateId index", async () => {
    await db.savedGames.put(game('g1', 'Old'));
    await db.history.bulkPut([
      record('h1', 'board-1', 'Old'), record('h2', 'board-1', 'Renamed earlier'), record('h3', 'board-2', 'Old'),
    ]);
    const where = vi.spyOn(db.history, 'where');
    const toCollection = vi.spyOn(db.history, 'toCollection');

    const match = await findTitleRenameMatch(request());

    expect(match).toMatchObject({ savedGame: { id: 'g1' }, renameSavedGame: true, historyCount: 1 });
    expect(where.mock.calls).toEqual([['templateId']]);
    expect(toCollection).not.toHaveBeenCalled();
  });

  it("renames the entry and only this board's records that still use the old name", async () => {
    await db.savedGames.put(game('g1', 'Old'));
    await db.history.bulkPut([
      record('mine-old', 'board-1', 'Old'),
      record('mine-other', 'board-1', 'Other title'),
      record('other-board', 'board-2', 'Old'),
    ]);

    const result = await applyTitleRenameCascade(request(), 'g1', 'board-1');

    expect(result).toEqual({ renamedSavedGame: true, renamedHistoryCount: 1 });
    expect(await db.savedGames.get('g1')).toEqual({ ...game('g1', 'New'), templateId: 'board-1' });
    const mine = await db.history.get('mine-old');
    expect(mine?.gameName).toBe('New');
    expect(mine?.updatedAt).toBeGreaterThan(2);
    expect((await db.history.get('mine-other'))?.gameName).toBe('Other title');
    expect(await db.history.get('other-board')).toEqual(record('other-board', 'board-2', 'Old'));
  });

  it("counts records of the pre-fork built-in ID and the forked ID", async () => {
    await db.history.bulkPut([record('h1', 'Built-in-x', 'Old'), record('h2', 'fork-1', 'Old')]);
    const match = await findTitleRenameMatch(request({ templateIds: ['Built-in-x', 'fork-1'] }));
    expect(match).toEqual({ savedGame: null, renameSavedGame: false, historyCount: 2 });
  });

  it("keeps a forked built-in's ID on later renames, but not another board's source", async () => {
    await db.builtins.put({ id: 'Built-in-x', name: 'X', columns: [], createdAt: 1 });
    const fork = { id: 'fork-1', name: 'Old', columns: [], createdAt: 1, sourceTemplateId: 'Built-in-x' };
    expect(await resolveBoardTemplateIds(fork, { ...fork, name: 'New' })).toEqual(['fork-1', 'Built-in-x']);
    const copy = { ...fork, sourceTemplateId: 'remote-board' };
    expect(await resolveBoardTemplateIds(copy, copy)).toEqual(['fork-1']);
  });

  it("never merges into another entry that already uses the new name, but still renames history", async () => {
    await db.savedGames.bulkPut([game('g1', 'Old'), game('g2', 'new')]);
    await db.history.put(record('h1', 'board-1', 'Old'));

    const match = await findTitleRenameMatch(request());
    expect(match).toMatchObject({ savedGame: { id: 'g1' }, renameSavedGame: false, historyCount: 1 });

    expect(await applyTitleRenameCascade(request(), 'g1', 'board-1'))
      .toEqual({ renamedSavedGame: false, renamedHistoryCount: 1 });
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'Old'));
    expect(await db.savedGames.get('g2')).toEqual(game('g2', 'new'));
    expect((await db.history.get('h1'))?.gameName).toBe('New');
  });

  it("re-checks the name inside the transaction when another entry took it meanwhile", async () => {
    await db.savedGames.put(game('g1', 'Old'));
    const match = await findTitleRenameMatch(request());
    expect(match.renameSavedGame).toBe(true);
    await db.savedGames.put(game('g2', 'NEW'));

    expect(await applyTitleRenameCascade(request(), 'g1', 'board-1'))
      .toEqual({ renamedSavedGame: false, renamedHistoryCount: 0 });
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'Old'));
  });

  it("unlinks this board's entry when it cannot take the new name (UX-011)", async () => {
    await db.savedGames.bulkPut([game('g1', 'Old', { templateId: 'board-1' }), game('g2', 'New')]);
    await db.history.put(record('h1', 'board-1', 'Old'));

    expect(await applyTitleRenameCascade(request(), 'g1', 'board-1'))
      .toEqual({ renamedSavedGame: false, renamedHistoryCount: 1 });
    const stored = await db.savedGames.get('g1');
    expect(stored).toEqual(game('g1', 'Old'));
    expect(stored && 'templateId' in stored).toBe(false);
    expect((await db.history.get('h1'))?.gameName).toBe('New');
  });

  it("keeps only links on entries named like the board, removing the property otherwise (UX-011)", async () => {
    await db.savedGames.bulkPut([
      game('stale', 'Old', { templateId: 'board-1' }),
      game('fork', 'New', { templateId: 'Built-in-x' }),
      game('elsewhere', 'Elsewhere', { templateId: 'board-9' }),
      game('plain', 'Plain'),
    ]);

    expect(await settleBoardLinks(['board-1', 'Built-in-x'], 'New', 'board-1')).toBe(2);

    const stale = await db.savedGames.get('stale');
    expect(stale && 'templateId' in stale).toBe(false);
    expect(await db.savedGames.get('fork')).toMatchObject({ templateId: 'board-1' });
    // Already correct: not written again.
    expect(await settleBoardLinks(['board-1', 'Built-in-x'], 'New', 'board-1')).toBe(0);
    expect(await db.savedGames.get('elsewhere')).toMatchObject({ templateId: 'board-9' });
    expect(await db.savedGames.get('plain')).toEqual(game('plain', 'Plain'));
  });

  it("prefers the entry linked to this board over the old name", async () => {
    await db.savedGames.bulkPut([game('linked', 'First', { templateId: 'board-1' }), game('named', 'Old')]);
    expect(await findTitleRenameMatch(request()))
      .toMatchObject({ savedGame: { id: 'linked' }, renameSavedGame: true });
  });

  it("does not treat this board's own entry as taking the new name", async () => {
    await db.savedGames.put(game('g1', 'New', { templateId: 'board-1' }));
    await db.history.put(record('h1', 'board-1', 'Old'));
    expect(await findTitleRenameMatch(request()))
      .toMatchObject({ savedGame: { id: 'g1' }, renameSavedGame: false, historyCount: 1 });
  });

  it("does not rename an entry with another BGG ID or a link to another board", async () => {
    await db.savedGames.put(game('g1', 'Old', { bggId: '123' }));
    expect(await findTitleRenameMatch(request({ bggId: '456' }))).toEqual(none);

    await db.templates.put({ id: 'board-9', name: 'Other board', columns: [], createdAt: 1 });
    await db.savedGames.put(game('g1', 'Old', { templateId: 'board-9' }));
    expect(await findTitleRenameMatch(request())).toEqual(none);
    expect(await applyTitleRenameCascade(request(), 'g1', 'board-1'))
      .toEqual({ renamedSavedGame: false, renamedHistoryCount: 0 });
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'Old', templateId: 'board-9' });

    await db.savedGames.put(game('g1', 'Old', { bggId: '456' }));
    expect(await findTitleRenameMatch(request({ bggId: '456' })))
      .toMatchObject({ savedGame: { id: 'g1' }, renameSavedGame: true, historyCount: 0 });
  });

  it("treats a link to a deleted board as no link: the entry is offered and renamed", async () => {
    await db.savedGames.put(game('g1', 'Old', { templateId: 'deleted-board' }));
    await db.history.put(record('h1', 'board-1', 'Old'));

    expect(await findTitleRenameMatch(request()))
      .toMatchObject({ savedGame: { id: 'g1' }, renameSavedGame: true, historyCount: 1 });
    expect(await applyTitleRenameCascade(request(), 'g1', 'board-1'))
      .toEqual({ renamedSavedGame: true, renamedHistoryCount: 1 });
    expect(await db.savedGames.get('g1')).toEqual({ ...game('g1', 'New'), templateId: 'board-1' });
  });

  it("removes a stale link to a deleted board when the entry is not renamed", async () => {
    await db.savedGames.put(game('g1', 'Old', { templateId: 'deleted-board' }));
    const match = await findTitleRenameMatch(request());
    expect(match.savedGame?.id).toBe('g1');

    expect(await settleBoardLinks(['board-1'], 'New', 'board-1', match.savedGame)).toBe(1);
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'Old'));
  });
});
