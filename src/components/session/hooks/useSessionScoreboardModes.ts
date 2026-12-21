import { useMemo, useRef } from 'react';
import type React from 'react';
import type { GameSession, GameTemplate, ScoreColumn } from '../../../types';
import type { UIState } from './useSessionState';
import { useToast } from '../../../hooks/useToast';
import { getModeColumnLabels, useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import { chooseGroupMode, findAmbiguousReplacements, getModeItemRanks, getPlayableModeOptions, moveShownRow, normalizeModeIds, resolveScoreboardModes, sortGroupsByItems, toggleMode } from '../../../utils/scoreboardModes';

type ModeResult = ReturnType<typeof resolveScoreboardModes>;

interface Options {
  template: GameTemplate;
  session: GameSession;
  activeModes: ModeResult;
  canManageSession: boolean;
  setUiState: React.Dispatch<React.SetStateAction<UIState>>;
  /** Stores the selection on this play; given the play to update, which may be newer than this render's. */
  applyModeIds: (ids: string[], play: GameSession) => Promise<void>;
  /** Saves the board; resolves with the play as saved with it, when there is one. */
  saveTemplate: (template: GameTemplate) => Promise<{ session?: GameSession | null } | void>;
}

const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every(id => right.includes(id));

/**
 * The expansion bar for one play. Editing and playing share it: it always shows, and changes,
 * the expansions this play actually uses.
 */
export function useSessionScoreboardModes({ template, session, activeModes, canManageSession, setUiState, applyModeIds, saveTemplate }: Options) {
  const t = useScoreboardModesTranslation();
  const { showToast } = useToast();
  const modeChangePending = useRef(false);
  // Read when a save finishes, after the board (and possibly this play) has re-rendered.
  const latest = useRef({ template, session });
  latest.current = { template, session };

  const modeOptions = useMemo(() => getPlayableModeOptions(template.scoreboardModes), [template.scoreboardModes]);
  /** Where each module's items sit in the table, for ordering a group's buttons like its items. */
  const boardRanks = useMemo(() => getModeItemRanks(template), [template]);
  /** Where each module's first row is shown, so the buttons follow the rows on screen. */
  const modeItemRanks = useMemo(() => {
    const ranks = new Map<string, number>();
    activeModes.template.columns.forEach((column, index) => {
      for (const id of activeModes.sources.get(column.id)?.requiredModeIds ?? []) if (!ranks.has(id)) ranks.set(id, index);
    });
    // Modules with no row on screen follow, in board order.
    for (const [id, rank] of boardRanks) if (!ranks.has(id)) ranks.set(id, activeModes.template.columns.length + rank);
    return ranks;
  }, [activeModes, boardRanks]);
  /** The base game's own item names, for naming the plain choice of a group that replaces one. */
  const baseRowNames = useMemo(() => new Set(template.columns.map(column => column.name)), [template.columns]);
  const gridModes: ModeResult = activeModes;
  const modeLabels = useMemo(() => {
    const labels = getModeColumnLabels(gridModes, modeOptions, t);
    // Flag base rows that share a name an expansion replaces, so the fix is easy to find.
    const ambiguous = findAmbiguousReplacements(template);
    const flagged = gridModes.template.columns.filter(column => ambiguous.includes(column.name) && !labels?.has(column.id));
    if (!flagged.length) return labels;
    const merged = new Map(labels);
    for (const column of flagged) {
      merged.set(column.id, { name: t('duplicateLabel'), description: t('conflict', { name: column.name }), warning: true });
    }
    return merged;
    // `t` changes identity every render; the labels only depend on the board and selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridModes, modeOptions, template]);

  const changeModes = async (ids: string[], board: GameTemplate, play: GameSession) => {
    const { directInputs } = resolveScoreboardModes(board, ids);
    if (directInputs.length) showToast({ message: t('directNotice', { name: directInputs.join('、') }), type: 'info' });
    setUiState(state => ({ ...state, editingCell: null, editingPlayerId: null, previewValue: 0 }));
    modeChangePending.current = true;
    try {
      await applyModeIds(ids, play);
    } catch {
      showToast({ message: t('modeChangeFailed'), type: 'error' });
    } finally {
      modeChangePending.current = false;
    }
  };

  const handleModeSelect = async (id: string) => {
    if (!canManageSession || modeChangePending.current) return;
    // Toggle against every defined expansion so one that has no rows right now stays selected.
    const allOptions = template.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, session.enabledModeIds);
    const toggled = toggleMode(allOptions, applied, id);
    // The base setup starts, like a new play, in the order of the rows.
    const ids = id === '' ? sortGroupsByItems(template.scoreboardModes, toggled) : toggled;
    if (!sameIds(ids, applied)) await changeModes(ids, template, session);
  };

  /** Puts `toId` in the place of `fromId` in a group (an empty `fromId` fills a free place; an empty `toId` clears one). */
  const handleGroupSelect = async (group: string, fromId: string, toId: string) => {
    if (!canManageSession || modeChangePending.current) return;
    const allOptions = template.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, session.enabledModeIds);
    const ids = chooseGroupMode(allOptions, applied, group, fromId, toId);
    if (!sameIds(ids, applied)) await changeModes(ids, template, session);
  };

  /**
   * After an item is saved under expansions, turn them on for this play so the item shows. Uses the saved
   * board and play when given: this render may not have them yet, nor a module added in the same save.
   */
  const enableModes = async (required: readonly string[], saved?: { template: GameTemplate; session: GameSession | null }) => {
    const board = saved?.template ?? latest.current.template;
    const play = saved?.session ?? latest.current.session;
    if (!canManageSession || modeChangePending.current || !required.length) return;
    const allOptions = board.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, play.enabledModeIds);
    // A grouped module replaces the other choice in its group.
    const ids = required.reduce((list, id) => list.includes(id) ? list : toggleMode(allOptions, list, id), applied);
    if (sameIds(ids, applied)) return;
    const added = allOptions.filter(option => ids.includes(option.id) && !applied.includes(option.id)).map(option => option.name).join('、');
    showToast({ message: t('enabledForPlay', { modes: added }), type: 'info' });
    await changeModes(ids, board, play);
  };

  /**
   * Stores a drag of one row as seen on screen. Groups shown as one run follow the new row order
   * in this play too, so the dragged row stays where it was dropped.
   */
  const handleRowsMoved = async (shown: readonly ScoreColumn[]) => {
    const keyOf = (column: ScoreColumn) => ({ id: column.id, key: activeModes.orderKeys.get(column.id) ?? column.id });
    const board = moveShownRow(template, activeModes.template.columns.map(keyOf), shown.map(keyOf));
    if (board === template) return;
    const result = await saveTemplate(board);
    const play = (result && result.session) || latest.current.session;
    const allOptions = board.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, play.enabledModeIds);
    const ids = sortGroupsByItems(board.scoreboardModes, applied);
    if (canManageSession && ids.join() !== applied.join()) await applyModeIds(ids, play);
  };

  return { handleRowsMoved, modeOptions, modeItemRanks, baseRowNames, modeLabels, gridModes, handleModeSelect, handleGroupSelect, enableModes };
}
