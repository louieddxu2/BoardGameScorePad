import { db } from '../db';
import type { GameTemplate, SavedListItem } from '../types';

/**
 * Board-title rename cascade (UX-007, UX-009).
 *
 * A game-list entry (savedGames) only knows its board through an optional
 * templateId link, kept only while the entry carries the board's name (UX-011); otherwise recent shortcuts find the board by BGG ID or an
 * exact name. These helpers find what a rename could also update and apply the
 * user's choice. History is read only through this board's templateId index.
 */

export interface TitleRenameRequest {
  oldName: string;
  newName: string;
  /** IDs this board's history may use: the pre-save, saved (possibly forked) and forked-from built-in IDs. */
  templateIds: string[];
  bggId?: string;
}

export interface TitleRenameMatch {
  /** This board's game-list entry: the one linked to the board, else an unlinked one named oldName. */
  savedGame: SavedListItem | null;
  /** The entry can take the new name: it differs and no other entry uses it (case-insensitive). */
  renameSavedGame: boolean;
  /** This board's history records still named oldName — exactly what "rename all" changes. */
  historyCount: number;
}

const normalizeBggId = (id?: string) => id?.trim().toLowerCase() || '';
const uniqueIds = (ids: (string | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))];

/**
 * Board IDs whose history belongs to this board. A forked built-in board
 * replaces its built-in, so records saved before the fork stay included on
 * every later rename, not only the one that forked it.
 */
export const resolveBoardTemplateIds = async (previous: GameTemplate, saved: GameTemplate): Promise<string[]> => {
  const sourceId = saved.sourceTemplateId || previous.sourceTemplateId;
  const isBuiltinSource = !!sourceId && await db.builtins.where(':id').equals(sourceId).count() > 0;
  return uniqueIds([previous.id, saved.id, isBuiltinSource ? sourceId : undefined]);
};

const isLinkedToBoard = (game: SavedListItem | undefined, templateIds: string[]): game is SavedListItem =>
  !!game?.templateId && templateIds.includes(game.templateId);

/** Primary-key lookups only: does a user or built-in board with this ID still exist? */
const boardExists = async (id: string) =>
  await db.templates.where(':id').equals(id).count() > 0 || await db.builtins.where(':id').equals(id).count() > 0;

/**
 * An entry named oldName whose BGG ID does not contradict this board and that
 * is not linked to another existing board. A link to a deleted board is stale
 * and counts as no link, as on the home list.
 */
const isFreeOldNameEntry = async (game: SavedListItem | undefined, request: TitleRenameRequest): Promise<boolean> => {
  if (!game || game.name !== request.oldName) return false;
  const gameBggId = normalizeBggId(game.bggId);
  if (gameBggId && gameBggId !== normalizeBggId(request.bggId)) return false;
  return !game.templateId || !await boardExists(game.templateId);
};

/** The game list is small; a filtered read finds the entry already linked to this board. */
const findBoardSavedGame = async (request: TitleRenameRequest, templateIds: string[]) => {
  const linked = await db.savedGames.filter(game => isLinkedToBoard(game, templateIds)).toArray();
  if (linked.length > 0) {
    return linked.find(game => game.name === request.oldName)
      ?? linked.reduce((newest, game) => (game.lastUsed > newest.lastUsed ? game : newest));
  }
  const byOldName = await db.savedGames.where('name').equals(request.oldName).first();
  return await isFreeOldNameEntry(byOldName, request) ? byOldName! : null;
};

/** The entry can be renamed unless it already has the name or another entry uses it (case-insensitive). */
const canRenameSavedGame = async (game: SavedListItem | null, newName: string) => {
  if (!game || game.name === newName) return false;
  const sameName = await db.savedGames.where('name').equalsIgnoreCase(newName).primaryKeys();
  return sameName.every(id => id === game.id);
};

const countBoardHistory = (templateIds: string[], oldName: string) => db.history
  .where('templateId').anyOf(templateIds)
  .filter(record => record.gameName === oldName)
  .count();

/** Reads the game list and only this board's history records. */
export const findTitleRenameMatch = async (request: TitleRenameRequest): Promise<TitleRenameMatch> => {
  const { oldName, newName } = request;
  if (!oldName || !newName || oldName === newName) return { savedGame: null, renameSavedGame: false, historyCount: 0 };
  const templateIds = uniqueIds(request.templateIds);
  const savedGame = await findBoardSavedGame(request, templateIds);
  const renameSavedGame = await canRenameSavedGame(savedGame, newName);
  const historyCount = await countBoardHistory(templateIds, oldName);
  return { savedGame, renameSavedGame, historyCount };
};

/**
 * Keep links to this board only on entries named like the board (UX-011).
 * An entry linked to this board under another name is unlinked (the
 * templateId property is removed), so it becomes a separate game and the
 * board's new name resolves by name again. An entry already named like the
 * board keeps its link, pointing at the saved (possibly forked) board ID.
 * Without a link ID (a simple board that is cleaned up after the game) every
 * link to this board is removed. `entry`, this board's entry found by the
 * lookup, also loses a stale link to a deleted board. Reads the small game
 * list only; never reads history.
 */
export const settleBoardLinks = async (
  templateIds: string[],
  newName: string,
  linkTemplateId: string | undefined,
  entry?: SavedListItem | null,
): Promise<number> => {
  const ids = uniqueIds(templateIds);
  const staleId = entry?.templateId && !ids.includes(entry.templateId) ? entry.id : undefined;
  return db.savedGames
    .filter(game => (game.id === staleId || isLinkedToBoard(game, ids))
      && (game.name !== newName || game.templateId !== linkTemplateId))
    .modify(game => {
      if (linkTemplateId && game.name === newName) game.templateId = linkTemplateId;
      else delete game.templateId;
    });
};

export interface TitleRenameCascadeResult {
  renamedSavedGame: boolean;
  renamedHistoryCount: number;
}

/**
 * "Rename all", in one transaction: rename the entry (name and link only,
 * keeping its ID, usage and relations) unless another entry took the name
 * meanwhile, in which case it is not linked (and unlinked if it was), and
 * rename this board's history records that still use the old name. A stale
 * link to a deleted board is overwritten or removed. Without a link ID (a
 * simple board) the entry is renamed but not linked. History changes bump
 * updatedAt so the regular Drive sync, which compares updatedAt, uploads
 * them; no per-record backup is started here.
 */
export const applyTitleRenameCascade = async (
  request: TitleRenameRequest,
  savedGameId: string | null,
  linkTemplateId: string | undefined,
): Promise<TitleRenameCascadeResult> => {
  const { oldName, newName } = request;
  const templateIds = uniqueIds(request.templateIds);
  // Board tables are only read here (stale-link check by primary key).
  return db.transaction('rw', [db.savedGames, db.history, db.templates, db.builtins], async () => {
    const current = savedGameId ? await db.savedGames.get(savedGameId) : undefined;
    const savedGame = isLinkedToBoard(current, templateIds) || await isFreeOldNameEntry(current, request)
      ? current! : null;
    // Re-check inside the transaction: never merge into another entry's name.
    const renamedSavedGame = await canRenameSavedGame(savedGame, newName);
    if (savedGame && renamedSavedGame) {
      await db.savedGames.update(savedGame.id, linkTemplateId
        ? { name: newName, templateId: linkTemplateId }
        : { name: newName });
    }
    // Only the renamed entry stays linked; an entry that kept another name is unlinked.
    await settleBoardLinks(templateIds, newName, linkTemplateId, savedGame);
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
