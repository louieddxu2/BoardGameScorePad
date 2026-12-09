import { useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { GameSession, GameTemplate } from '../../../types';
import type { UIState } from './useSessionState';
import { useToast } from '../../../hooks/useToast';
import { getModeColumnLabels, useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import { chooseGroupMode, findAmbiguousReplacements, getModeItemRanks, getPlayableModeOptions, normalizeModeIds, resolveAllRows, resolveScoreboardModes, toggleMode } from '../../../utils/scoreboardModes';

type ModeResult = ReturnType<typeof resolveScoreboardModes>;

interface Options {
  template: GameTemplate;
  session: GameSession;
  activeModes: ModeResult;
  canManageSession: boolean;
  setUiState: React.Dispatch<React.SetStateAction<UIState>>;
  /** Stores the selection on this play; given the play to update, which may be newer than this render's. */
  applyModeIds: (ids: string[], play: GameSession) => Promise<void>;
}

const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every(id => right.includes(id));

/**
 * The expansion bar for one play. Editing and playing share it: it always shows, and changes,
 * the expansions this play actually uses.
 */
export function useSessionScoreboardModes({ template, session, activeModes, canManageSession, setUiState, applyModeIds }: Options) {
  const t = useScoreboardModesTranslation();
  const { showToast } = useToast();
  const modeChangePending = useRef(false);
  /** The whole item table at once, for arranging and reviewing it; score entry pauses meanwhile. */
  const [showAll, setShowAll] = useState(false);
  // Read when a save finishes, after the board (and possibly this play) has re-rendered.
  const latest = useRef({ template, session });
  latest.current = { template, session };

  const modeOptions = useMemo(() => getPlayableModeOptions(template.scoreboardModes), [template.scoreboardModes]);
  /** Where each module's items sit in the table, for ordering a group's buttons like its items. */
  const modeItemRanks = useMemo(() => getModeItemRanks(template), [template]);
  const allRows = useMemo(() => showAll && modeOptions.length ? resolveAllRows(template, activeModes.enabled) : undefined,
    [activeModes.enabled, modeOptions.length, showAll, template]);
  const gridModes: ModeResult = allRows ?? activeModes;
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
    // In the whole-table view no choice shows as selected, so a tap there starts a fresh choice.
    const fromAll = showAll;
    setShowAll(false);
    if (!canManageSession || modeChangePending.current) return;
    // Toggle against every defined expansion so one that has no rows right now stays selected.
    const allOptions = template.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, session.enabledModeIds);
    const ids = toggleMode(allOptions, fromAll ? [] : applied, id);
    if (!sameIds(ids, applied)) await changeModes(ids, template, session);
  };

  /** Puts `toId` in the place of `fromId` in a group (an empty `fromId` fills a free place; an empty `toId` clears one). */
  const handleGroupSelect = async (group: string, fromId: string, toId: string) => {
    const fromAll = showAll;
    setShowAll(false);
    if (!canManageSession || modeChangePending.current) return;
    const allOptions = template.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, session.enabledModeIds);
    const ids = chooseGroupMode(allOptions, applied, group, fromId, toId);
    if (fromAll || !sameIds(ids, applied)) await changeModes(ids, template, session);
  };

  /** Opens or closes the whole-table view; tapping a score cell there closes it. */
  const toggleShowAll = () => {
    setShowAll(!showAll);
    if (!showAll) showToast({ message: t('showAllHint'), type: 'info' });
  };

  /** After an item is saved under expansions, turn them on for this play so the item shows. */
  const enableModes = async (required: readonly string[]) => {
    const { template: board, session: play } = latest.current;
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

  return { modeOptions, modeItemRanks, modeLabels, gridModes, fixedRowIds: allRows?.fixedRowIds, showAll: !!allRows, toggleShowAll, handleModeSelect, handleGroupSelect, enableModes };
}
