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

/** The expansion bar's selection for one play: what is shown and what is previewed while editing. */
export function useSessionScoreboardModes({ template, session, activeModes, isModePreview, canManageSession, setUiState, applyModeIds }: Options) {
  const t = useScoreboardModesTranslation();
  const { showToast } = useToast();
  const [previewModeIds, setPreviewModeIds] = useState<string[] | null>(null);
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

  const handleModeSelect = async (id: string) => {
    if (!canManageSession || modeChangePending.current) return;
    // Toggle against every defined expansion so one that has no rows right now stays selected.
    const allOptions = template.scoreboardModes?.options ?? [];
    const applied = normalizeModeIds(allOptions, session.enabledModeIds);
    const ids = toggleMode(allOptions, previewing ? displayedModes.enabled : applied, id);
    const { conflicts, directInputs } = resolveScoreboardModes(template, ids);
    const conflict = conflicts[0];
    if (isModePreview) setPreviewModeIds(ids);
    if (conflict !== undefined) {
      showToast({ message: t('conflict', { name: conflict }), type: 'error' });
      if (!isModePreview) return;
    } else if (directInputs.length) {
      showToast({ message: t('directNotice', { name: directInputs.join('、') }), type: 'info' });
    }
    setUiState(state => ({ ...state, editingCell: null, editingPlayerId: null, previewValue: 0 }));
    if (isModePreview || sameIds(ids, applied)) return;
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
    setPreviewModeIds,
    handleModeSelect,
    resetModeSelection: () => setPreviewModeIds(null),
  };
}
