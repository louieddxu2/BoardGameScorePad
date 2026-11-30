import { db } from '../db';
import type { GameTemplate, SavedListItem } from '../types';
import { getAutoConnectPreference } from './googleDrive';
import { backupTemplateToCloud } from '../hooks/sessionCloudBackup';
import { isDisposableTemplate } from '../utils/templateUtils';

/**
 * Board-title rename cascade (UX-007, UX-009, UX-012).
 *
 * Game-list entries, boards and history records match a game by name (and
 * BGG ID), never by a stored board link. After an active-session board rename
 * these helpers find what else still uses the old name and rename it on
 * request. All lookups use indexes (savedGames.name, templates.name,
 * history.gameName); built-in boards are never renamed.
 */

export interface TitleRenameRequest {
  oldName: string;
  newName: string;
  /** This board's IDs (before and after a built-in fork); they are not "other" boards. */
  boardIds: string[];
  bggId?: string;
}

export interface TitleRenameMatch {
  /** The game-list entry named oldName that can take newName, if any. */
  savedGameId: string | null;
  /** The user's other boards named oldName. */
  boardCount: number;
  /** All history records named oldName, whichever board created them. */
  historyCount: number;
}

export interface TitleRenameCascadeResult {
  renamedSavedGame: boolean;
  renamedBoards: GameTemplate[];
  renamedHistoryCount: number;
}

const EMPTY_MATCH: TitleRenameMatch = { savedGameId: null, boardCount: 0, historyCount: 0 };

const normalizeBggId = (id?: string) => id?.trim().toLowerCase() || '';

const isChange = ({ oldName, newName }: TitleRenameRequest) => !!oldName && !!newName && oldName !== newName;

/**
 * The entry named oldName (unique name index), when its BGG ID does not
 * contradict the board and no other entry already uses newName
 * (case-insensitive): entries are never merged.
 */
const findRenamableSavedGame = async (request: TitleRenameRequest): Promise<SavedListItem | null> => {
  const game = await db.savedGames.where('name').equals(request.oldName).first();
  if (!game) return null;
  const gameBggId = normalizeBggId(game.bggId);
  if (gameBggId && gameBggId !== normalizeBggId(request.bggId)) return null;
  const sameName = await db.savedGames.where('name').equalsIgnoreCase(request.newName).primaryKeys();
  return sameName.every(id => id === game.id) ? game : null;
};

/** The user's other boards named oldName, by the templates name index. */
const otherBoards = (request: TitleRenameRequest) => db.templates
  .where('name').equals(request.oldName)
  .filter(board => !request.boardIds.includes(board.id));

const historyByName = (oldName: string) => db.history.where('gameName').equals(oldName);

/** Counts only; reads the matching game-list entry and nothing else in full. */
export const findTitleRenameMatch = async (request: TitleRenameRequest): Promise<TitleRenameMatch> => {
  if (!isChange(request)) return EMPTY_MATCH;
  const savedGame = await findRenamableSavedGame(request);
  const boardIds = await db.templates.where('name').equals(request.oldName).primaryKeys();
  const boardCount = boardIds.filter(id => !request.boardIds.includes(String(id))).length;
  const historyCount = await historyByName(request.oldName).count();
  return { savedGameId: savedGame?.id ?? null, boardCount, historyCount };
};

/**
 * "Yes", in one transaction: rename the game-list entry (name only, keeping
 * its ID, usage and relations) unless its eligibility changed meanwhile, the
 * user's other boards named oldName (name and updatedAt, as a normal board
 * save does), and every history record named oldName (gameName and
 * updatedAt, which the regular Drive sync compares).
 */
export const applyTitleRenameCascade = async (
  request: TitleRenameRequest,
  savedGameId: string | null,
): Promise<TitleRenameCascadeResult> => {
  if (!isChange(request)) return { renamedSavedGame: false, renamedBoards: [], renamedHistoryCount: 0 };
  const { oldName, newName } = request;
  return db.transaction('rw', [db.savedGames, db.templates, db.history], async () => {
    const savedGame = savedGameId ? await findRenamableSavedGame(request) : null;
    const renamedSavedGame = !!savedGame && savedGame.id === savedGameId;
    if (renamedSavedGame) await db.savedGames.update(savedGame!.id, { name: newName });

    const now = Date.now();
    const boards = await otherBoards(request).toArray();
    const renamedBoards = boards.map(board => ({ ...board, name: newName, updatedAt: now }));
    if (renamedBoards.length > 0) await db.templates.bulkPut(renamedBoards);

    const renamedHistoryCount = await historyByName(oldName).modify(record => {
      record.gameName = newName;
      record.updatedAt = now;
    });
    return { renamedSavedGame, renamedBoards, renamedHistoryCount };
  });
};

const readPinnedIds = (): string[] => {
  try {
    const ids = JSON.parse(localStorage.getItem('sm_pinned_ids') || '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
};

/** Back up renamed boards like a normal board save: cloud on, disposable boards skipped. */
export const backupRenamedBoards = (boards: GameTemplate[]) => {
  if (boards.length === 0 || !getAutoConnectPreference()) return;
  const pinnedIds = readPinnedIds();
  boards
    .filter(board => !isDisposableTemplate(board, pinnedIds))
    .forEach(board => { backupTemplateToCloud(board).catch(console.error); });
};
