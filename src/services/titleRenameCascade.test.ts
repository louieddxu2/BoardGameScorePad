import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../db';
import type { GameTemplate, HistoryRecord, SavedListItem } from '../types';
import { applyTitleRenameCascade, findTitleRenameMatch, type TitleRenameRequest } from './titleRenameCascade';

const game = (id: string, name: string, extra: Partial<SavedListItem> = {}): SavedListItem => ({
  id, name, lastUsed: 500, usageCount: 7, meta: { relations: { players: [{ id: 'p1' }] } }, ...extra,
});

const record = (id: string, templateId: string, gameName: string): HistoryRecord => ({
  id, templateId, gameName, startTime: 1, endTime: 2, updatedAt: 2, players: [], winnerIds: [],
} as unknown as HistoryRecord);

const scoreColumn = { id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true } as GameTemplate['columns'][number];
const board = (id: string, name: string, extra: Partial<GameTemplate> = {}): GameTemplate => ({
  id, name, columns: [scoreColumn], createdAt: 1, updatedAt: 1, description: 'keep me', ...extra,
});

const request = (extra: Partial<TitleRenameRequest> = {}): TitleRenameRequest => ({
  oldName: 'Old', newName: 'New', boardIds: ['board-1'], ...extra,
});

describe('titleRenameCascade by name (UX-012)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
  });
  afterEach(() => vi.restoreAllMocks());

  const none = { savedGameId: null, boardCount: 0, historyCount: 0 };

  it('finds nothing when nothing uses the old name', async () => {
    await db.savedGames.put(game('other', 'Other'));
    await db.templates.put(board('board-2', 'Other'));
    await db.history.put(record('h-other', 'board-2', 'Other'));
    expect(await findTitleRenameMatch(request())).toEqual(none);
  });

  it('finds nothing when the name did not change', async () => {
    await db.savedGames.put(game('g1', 'Old'));
    const where = vi.spyOn(db.savedGames, 'where');
    expect(await findTitleRenameMatch(request({ newName: 'Old' }))).toEqual(none);
    expect(where).not.toHaveBeenCalled();
  });

  it('counts every history record named oldName through the gameName index, whichever board made it', async () => {
    await db.history.bulkPut([
      record('mine', 'board-1', 'Old'),
      record('other-user-board', 'board-2', 'Old'),
      record('builtin', 'builtin-x', 'Old'),
      record('deleted-simple', 'deleted-simple-board', 'Old'),
      record('different', 'board-1', 'Older'),
    ]);
    const where = vi.spyOn(db.history, 'where');
    const toCollection = vi.spyOn(db.history, 'toCollection');
    const toArray = vi.spyOn(db.history, 'toArray');

    expect(await findTitleRenameMatch(request())).toEqual({ ...none, historyCount: 4 });
    expect(where.mock.calls).toEqual([['gameName']]);
    expect(toCollection).not.toHaveBeenCalled();
    expect(toArray).not.toHaveBeenCalled();
  });

  it("counts the user's other boards named oldName, not this board and not built-ins", async () => {
    await db.templates.bulkPut([board('board-1', 'Old'), board('board-2', 'Old'), board('board-3', 'Other')]);
    await db.builtins.put(board('builtin-x', 'Old'));
    expect(await findTitleRenameMatch(request())).toEqual({ ...none, boardCount: 1 });
  });

  it('offers the entry only without a conflicting BGG ID', async () => {
    await db.savedGames.put(game('g1', 'Old', { bggId: '13' }));
    expect(await findTitleRenameMatch(request({ bggId: '13' }))).toMatchObject({ savedGameId: 'g1' });
    expect(await findTitleRenameMatch(request({ bggId: '99' }))).toMatchObject({ savedGameId: null });
    expect(await findTitleRenameMatch(request())).toMatchObject({ savedGameId: null });
  });

  it('never merges: an entry using the new name (any case) skips the entry, others are still offered', async () => {
    await db.savedGames.bulkPut([game('g1', 'Old'), game('g2', 'new')]);
    await db.templates.put(board('board-2', 'Old'));
    await db.history.put(record('h1', 'board-1', 'Old'));

    const match = await findTitleRenameMatch(request());
    expect(match).toEqual({ savedGameId: null, boardCount: 1, historyCount: 1 });

    const result = await applyTitleRenameCascade(request(), match.savedGameId);
    expect(result.renamedSavedGame).toBe(false);
    expect(result.renamedBoards.map(b => b.id)).toEqual(['board-2']);
    expect(result.renamedHistoryCount).toBe(1);
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'Old'));
    expect(await db.savedGames.get('g2')).toEqual(game('g2', 'new'));
  });

  it('a case-only rename can rename the entry itself', async () => {
    await db.savedGames.put(game('g1', 'old'));
    const match = await findTitleRenameMatch(request({ oldName: 'old', newName: 'Old' }));
    expect(match.savedGameId).toBe('g1');
    await applyTitleRenameCascade(request({ oldName: 'old', newName: 'Old' }), 'g1');
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'Old'));
  });

  it('renames the entry, other boards (name and updatedAt only) and all same-name history in one go', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(5000);
    await db.savedGames.put(game('g1', 'Old'));
    await db.templates.bulkPut([board('board-1', 'New'), board('board-2', 'Old'), board('board-3', 'Other')]);
    await db.builtins.put(board('builtin-x', 'Old'));
    await db.history.bulkPut([
      record('mine', 'board-1', 'Old'),
      record('builtin', 'builtin-x', 'Old'),
      record('deleted', 'gone', 'Old'),
      record('different', 'board-1', 'Other'),
    ]);
    const transaction = vi.spyOn(db, 'transaction');

    const match = await findTitleRenameMatch(request());
    expect(match).toEqual({ savedGameId: 'g1', boardCount: 1, historyCount: 3 });
    const result = await applyTitleRenameCascade(request(), match.savedGameId);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(result.renamedSavedGame).toBe(true);
    expect(result.renamedHistoryCount).toBe(3);
    expect(result.renamedBoards).toEqual([{ ...board('board-2', 'New'), updatedAt: 5000 }]);
    // The entry keeps its ID, usage and relations; no link is written.
    const stored = await db.savedGames.get('g1');
    expect(stored).toEqual(game('g1', 'New'));
    expect(stored && 'templateId' in stored).toBe(false);
    expect(await db.templates.get('board-2')).toEqual({ ...board('board-2', 'New'), updatedAt: 5000 });
    expect(await db.templates.get('board-3')).toEqual(board('board-3', 'Other'));
    expect(await db.builtins.get('builtin-x')).toEqual(board('builtin-x', 'Old'));
    expect(await db.history.get('mine')).toMatchObject({ gameName: 'New', updatedAt: 5000 });
    expect(await db.history.get('builtin')).toMatchObject({ gameName: 'New', updatedAt: 5000 });
    expect(await db.history.get('deleted')).toMatchObject({ gameName: 'New', updatedAt: 5000 });
    expect(await db.history.get('different')).toMatchObject({ gameName: 'Other', updatedAt: 2 });
  });

  it('does not rename the entry if another entry took the new name before applying', async () => {
    await db.savedGames.put(game('g1', 'Old'));
    const match = await findTitleRenameMatch(request());
    await db.savedGames.put(game('g2', 'New'));
    const result = await applyTitleRenameCascade(request(), match.savedGameId);
    expect(result.renamedSavedGame).toBe(false);
    expect(await db.savedGames.get('g1')).toEqual(game('g1', 'Old'));
  });

  it('ignores a templateId left on an entry by the earlier link mechanism', async () => {
    await db.savedGames.put({ ...game('g1', 'Old'), templateId: 'board-9' } as SavedListItem);
    const match = await findTitleRenameMatch(request());
    expect(match.savedGameId).toBe('g1');
    await applyTitleRenameCascade(request(), 'g1');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'New', templateId: 'board-9' });
  });
});
