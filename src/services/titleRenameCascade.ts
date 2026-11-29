import { db } from '../db';
import type { SavedListItem } from '../types';

/**
 * Board-title rename cascade (UX-007).
 *
 * A game-list entry (savedGames) has no template reference of its own: recent
 * shortcuts find their board by BGG ID or an exact name. Renaming a board
 * therefore orphaned its entry. These helpers find what a rename could also
 * update, using indexed lookups only, and apply the user's choice.
 */

export interface TitleRenameRequest {
  oldName: string;
  newName: string;
  /** IDs this board's history may use: the pre-save ID and the saved (possibly forked) ID. */
  templateIds: string[];
  bggId?: string;
}

export type TitleRenameMatch =
  | { kind: 'none' }
  /** The new name belongs to another game: never merge, only remember the board. */
  | { kind: 'linkOnly'; savedGame: SavedListItem }
  | { kind: 'offer'; savedGame: SavedListItem | null; historyCount: number };

const normalizeBggId = (id?: string) => id?.trim().toLowerCase() || '';
const uniqueIds = (ids: string[]) => [...new Set(ids.filter(Boolean))];

const isEligibleSavedGame = (game: SavedListItem | undefined, request: TitleRenameRequest): game is SavedListItem => {
  if (!game || game.name !== request.oldName) return false;
  // An explicit link to some other board means the entry is not this board's.
  if (game.templateId && !request.templateIds.includes(game.templateId)) return false;
  const gameBggId = normalizeBggId(game.bggId);
  return !gameBggId || gameBggId === normalizeBggId(request.bggId);
};

/** Another entry already uses the new name (case-insensitive, as the game list merges names that way). */
const isNameTakenByOther = async (newName: string, ownId?: string) => {
  const sameName = await db.savedGames.where('name').equalsIgnoreCase(newName).primaryKeys();
  return sameName.some(id => id !== ownId);
};

/**
 * Indexed lookups only: one unique-name read of savedGames, one templateId
 * index count of history (no record contents), and a name-index check of the
 * new name when something was found.
 */
export const findTitleRenameMatch = async (request: TitleRenameRequest): Promise<TitleRenameMatch> => {
  const { oldName, newName } = request;
  if (!oldName || !newName || oldName === newName) return { kind: 'none' };

  const row = await db.savedGames.where('name').equals(oldName).first();
  const savedGame = isEligibleSavedGame(row, request) ? row : null;
  const historyCount = await db.history.where('templateId').anyOf(uniqueIds(request.templateIds)).count();
  if (!savedGame && historyCount === 0) return { kind: 'none' };

  if (await isNameTakenByOther(newName, savedGame?.id)) {
    return savedGame ? { kind: 'linkOnly', savedGame } : { kind: 'none' };
  }
  return { kind: 'offer', savedGame, historyCount };
};

/** Remember which board a game-list entry belongs to (non-indexed field, no schema change). */
export const linkSavedGameToTemplate = async (savedGameId: string, templateId: string): Promise<void> => {
  await db.savedGames.update(savedGameId, { templateId });
};

export interface TitleRenameCascadeResult {
  renamedSavedGame: boolean;
  renamedHistoryCount: number;
}

/**
 * "Rename all": rename the entry (name only, keeping its ID, usage and
 * relations) and this board's history records that still use the old name, in
 * one transaction. History changes bump updatedAt so the regular Drive sync,
 * which compares updatedAt, uploads them; no per-record backup is started here.
 */
export const applyTitleRenameCascade = async (
  request: TitleRenameRequest,
  savedGameId: string | null,
  linkTemplateId: string,
): Promise<TitleRenameCascadeResult> => {
  const { oldName, newName } = request;
  const templateIds = uniqueIds(request.templateIds);
  return db.transaction('rw', db.savedGames, db.history, async () => {
    const current = savedGameId ? await db.savedGames.get(savedGameId) : undefined;
    const savedGame = isEligibleSavedGame(current, request) ? current : null;
    // Re-check inside the transaction: never merge into another entry's name.
    if (await isNameTakenByOther(newName, savedGame?.id)) {
      if (savedGame) await db.savedGames.update(savedGame.id, { templateId: linkTemplateId });
      return { renamedSavedGame: false, renamedHistoryCount: 0 };
    }
    let renamedSavedGame = false;
    if (savedGame) {
      await db.savedGames.update(savedGame.id, { name: newName });
      renamedSavedGame = true;
    }
    const now = Date.now();
    const renamedHistoryCount = await db.history
      .where('templateId').anyOf(templateIds)
      .filter(record => record.gameName === oldName)
      .modify(record => {
        record.gameName = newName;
        record.updatedAt = now;
      });
    return { renamedSavedGame, renamedHistoryCount };
  });
};
