import { useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { GameSession, GameTemplate } from '../../../types';
import type { UIState } from './useSessionState';
import { useToast } from '../../../hooks/useToast';
import { getModeColumnLabels, useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import { getPlayableModeOptions, normalizeModeIds, resolveScoreboardModes, toggleMode } from '../../../utils/scoreboardModes';
import { calculateScoreSession } from '../../../utils/sessionScoring';

type ModeResult = ReturnType<typeof resolveScoreboardModes>;

interface Options {
  template: GameTemplate;
  session: GameSession;
  activeModes: ModeResult;
  /** Edit mode: selections only preview the board and never change this play. */
  isModePreview: boolean;
  canManageSession: boolean;
  setUiState: React.Dispatch<React.SetStateAction<UIState>>;
  applyModeIds: (ids: string[]) => Promise<void>;
}

const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every(id => right.includes(id));

/**
 * The expansion bar's selection for one play: what is shown, what is previewed while editing,
 * and a conflicting selection that waits for more expansions before it is applied.
 */
export function useSessionScoreboardModes({ template, session, activeModes, isModePreview, canManageSession, setUiState, applyModeIds }: Options) {
  const t = useScoreboardModesTranslation();
  const { showToast } = useToast();
  const [previewModeIds, setPreviewModeIds] = useState<string[] | null>(null);
  // A combination such as A + B can conflict while A + B + C is valid, so it is kept here
  // instead of being rejected; this play keeps its last valid selection meanwhile.
  const [pending, setPending] = useState<{ sessionId: string; ids: string[] } | null>(null);
  const modeChangePending = useRef(false);

  const previewing = isModePreview && previewModeIds !== null;
  const displayedModes = useMemo(() => previewing
    ? resolveScoreboardModes(template, previewModeIds) : activeModes,
  [activeModes, previewing, previewModeIds, template]);
  const modeOptions = useMemo(() => getPlayableModeOptions(template.scoreboardModes), [template.scoreboardModes]);
  const dataSession = useMemo(() => previewing
    ? calculateScoreSession({ ...session, enabledModeIds: displayedModes.enabled }, template)
    : session, [displayedModes.enabled, previewing, session, template]);
  const modeLabels = getModeColumnLabels(displayedModes, modeOptions, t);
  const pendingIds = !isModePreview && pending?.sessionId === session.id ? pending.ids : null;

  const handleModeSelect = async (id: string) => {
    if (!canManageSession || modeChangePending.current) return;
    // Toggle against every defined expansion so one that has no rows right now stays selected.
    const allOptions = template.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, session.enabledModeIds);
    const current = pendingIds ?? (previewing ? displayedModes.enabled : applied);
    const ids = toggleMode(allOptions, current, id);
    const conflict = resolveScoreboardModes(template, ids).conflicts[0];
    setUiState(state => ({ ...state, editingCell: null, editingPlayerId: null, previewValue: 0 }));
    if (isModePreview) {
      setPreviewModeIds(ids);
      if (conflict !== undefined) showToast({ message: t('conflict', { name: conflict }), type: 'error' });
      return;
    }
    if (conflict !== undefined) {
      setPending({ sessionId: session.id, ids });
      showToast({ message: t('pendingConflict', { name: conflict }), type: 'warning' });
      return;
    }
    setPending(null);
    if (sameIds(ids, applied)) return;
    modeChangePending.current = true;
    try {
      await applyModeIds(ids);
    } catch {
      showToast({ message: t('modeChangeFailed'), type: 'error' });
    } finally {
      modeChangePending.current = false;
    }
  };

  return {
    previewing,
    displayedModes,
    displayTemplate: displayedModes.template,
    modeOptions,
    dataSession,
    modeLabels,
    /** The bar shows a waiting selection when there is one. */
    selectedModeIds: pendingIds ?? displayedModes.enabled,
    isSelectionPending: pendingIds !== null,
    setPreviewModeIds,
    handleModeSelect,
    resetModeSelection: () => { setPreviewModeIds(null); setPending(null); },
  };
}
