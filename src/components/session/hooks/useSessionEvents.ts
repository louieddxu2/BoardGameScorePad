import React, { useCallback, useEffect, useRef } from 'react';
import { GameSession, GameTemplate, ScoreColumn, SavedListItem } from '../../../types';
import { useSessionState } from './useSessionState';
import { useSessionNavigation } from './useSessionNavigation';
import { generateId } from '../../../utils/idGenerator';
import { syncPartsFromIds } from '../../../utils/scoring';
import { useToast } from '../../../hooks/useToast';
import { DATA_LIMITS } from '../../../dataLimits';
import { bgStatsEntityService } from '../../../features/bgstats/services/bgStatsEntityService';
import { useSessionTranslation } from '../../../i18n/session';
import { getTopModalId, useModalBackHandler } from '../../../hooks/useModalBackHandler';
import { useTranslation } from '../../../i18n';
import { useVoiceAnnouncements } from './useVoiceAnnouncements';
import { SessionCapabilities } from '../../../features/multiplayer/sessionCapabilities';
import { resolveManualIdentityFlag } from './playerIdentity';
import { sessionHasPlayData } from '../../../hooks/sessionRecords';
import { getInitialScoreInputPreviewValue } from '../scoreInputPreview';
import { useTitleRenameCascade } from './useTitleRenameCascade';
import { useTitleEditTapGuard } from './useTitleEditTapGuard';
import { makeCopyName } from '../../../utils/copyName';
import { getDefinedColumns } from '../../../utils/scoreboardModes';
import type { ColumnModeAssignment, ModeOptionsChange } from '../../shared/column-editor/ColumnModePicker';
import { deleteModeOption, saveModeColumn, saveModeOptions, useScoreboardModeEditing } from './useScoreboardModeEditing';

interface SessionViewProps {
  session: GameSession;
  template: GameTemplate;
  inputTemplate?: GameTemplate;
  canConfigureModes?: boolean;
  /** Called after an item is saved under expansions, so they can be turned on for this play. */
  onModesAssigned?: (ids: string[]) => Promise<void>;
  savedPlayers: SavedListItem[]; // Renamed
  allSavedPlayers?: SavedListItem[];
  onUpdateSession: (session: GameSession) => void;
  // SessionView resolves to the saved (possibly forked) template; read-only views return nothing.
  onUpdateTemplate: (template: GameTemplate) => void | Promise<unknown>;
  onUpdateSavedPlayer: (name: string, uuid?: string) => void; // Renamed
  onExit: () => void;
  onResetScores: () => void;
  isVoiceEnabled?: boolean;
  onToggleVoice?: () => void;
  multiplayerCapabilities?: SessionCapabilities;
  isMultiplayerRoomActive?: boolean;
}

interface LocalUiState {
  isPhotoPreviewOpen: boolean;
  onClosePhotoPreview: () => void;
}

type SessionStateHook = ReturnType<typeof useSessionState>;

export const useSessionEvents = (
  props: SessionViewProps,
  sessionState: SessionStateHook,
  localUiState?: LocalUiState
) => {
  const { session, template, savedPlayers, allSavedPlayers, onUpdateSession, onUpdateTemplate, onUpdateSavedPlayer, onExit, onResetScores, isVoiceEnabled, isMultiplayerRoomActive } = props;
  const { uiState, setUiState } = sessionState;
  const { showToast } = useToast();
  const { t } = useSessionTranslation();
  const { language } = useTranslation();
  const modeEditor = useScoreboardModeEditing(template);
  const inputTemplate = props.inputTemplate ?? template;

  const navigation = useSessionNavigation({
    session,
    template: inputTemplate,
    editingCell: uiState.editingCell,
    editingPlayerId: uiState.editingPlayerId,
    setEditingCell: (cell) => setUiState(prev => ({
      ...prev,
      editingCell: cell,
      editingPlayerId: null,
      previewValue: getInitialScoreInputPreviewValue(session, inputTemplate, cell),
      ...(cell ? { overwriteMode: true } : {}),
    })),
    setEditingPlayerId: (id) => setUiState(prev => ({ ...prev, editingPlayerId: id, editingCell: null, previewValue: 0 })),
    canEditScore: props.multiplayerCapabilities?.canEditScore,
    canEditTotal: props.multiplayerCapabilities?.canEditTotal,
    canEditPlayers: props.multiplayerCapabilities?.canEditPlayers,
  });

  // [Optimization] Use Ref to track latest UI State without triggering effect re-run
  const uiStateRef = useRef(uiState);
  const sessionRef = useRef(session);
  const localUiStateRef = useRef(localUiState);
  const isMultiplayerRoomActiveRef = useRef(Boolean(isMultiplayerRoomActive));
  // [Fix] Track onExit in a ref to prevent listener re-binding when parent re-renders
  const onExitRef = useRef(onExit);

  useEffect(() => { uiStateRef.current = uiState; }, [uiState]);
  useEffect(() => { sessionRef.current = session; }, [session]);
  useEffect(() => { localUiStateRef.current = localUiState; }, [localUiState]);
  useEffect(() => { isMultiplayerRoomActiveRef.current = Boolean(isMultiplayerRoomActive); }, [isMultiplayerRoomActive]);
  useEffect(() => { onExitRef.current = onExit; }, [onExit]);

  // --- Voice Feedback Logic ---
  useVoiceAnnouncements({
    isVoiceEnabled,
    language,
    uiState,
    session,
    template: inputTemplate,
    t
  });

  // --- Back Button Logic (History Stack Managed UI) ---
  // The explicit toolbox is below score/player input, never the short-board default layout.
  const { triggerClose: closeToolboxHistory } = useModalBackHandler(
    uiState.isToolboxOpen && !sessionState.isShortList,
    () => setUiState(p => ({ ...p, isToolboxOpen: false })),
    'session-toolbox',
    { immediate: true },
  );
  const pendingToolboxHistoryRef = useRef<Promise<void> | null>(null);

  // 1. Input Panel (Score Cell / Player Name)
  const { triggerClose: closeInputHistory } = useModalBackHandler(
    uiState.editingCell !== null || uiState.editingPlayerId !== null,
    () => setUiState(p => ({ ...p, editingCell: null, editingPlayerId: null, previewValue: 0 })),
    'session-input-panel'
  );

  // 2. Game Title Editing
  // The header reports its draft so the back key keeps the typed name, like tapping elsewhere.
  const titleDraftRef = useRef('');
  // Follows rendered open/close transitions; a commit clears it at once so blur/back cannot repeat it.
  const isTitleEditingRef = useRef(false);
  const offerTitleRenameCascade = useTitleRenameCascade(props.multiplayerCapabilities?.canEditTemplate !== false);
  const renderedTitleEditingRef = useRef(false);
  if (renderedTitleEditingRef.current !== uiState.isEditingTitle) {
    renderedTitleEditingRef.current = uiState.isEditingTitle;
    isTitleEditingRef.current = uiState.isEditingTitle;
  }
  const commitTitle = (newTitle: string) => {
    if (!isTitleEditingRef.current) return false;
    isTitleEditingRef.current = false;
    const name = newTitle.trim();
    if (name) {
      const pendingSave = onUpdateTemplate({ ...template, name });
      offerTitleRenameCascade(template, name, pendingSave);
    }
    setUiState(p => ({ ...p, isEditingTitle: false }));
    return true;
  };
  const { triggerClose: closeTitleHistory } = useModalBackHandler(
    uiState.isEditingTitle,
    () => { commitTitle(titleDraftRef.current); },
    'session-title-edit'
  );
  // A tap on the score sheet while renaming only ends the rename (UX-008).
  const titleEditTapGuard = useTitleEditTapGuard(
    () => isTitleEditingRef.current,
    () => { void handleTitleSubmit(titleDraftRef.current); },
  );

  // 3. Share Menu Popover
  const { zIndex: shareMenuZIndex } = useModalBackHandler(
    uiState.showShareMenu,
    () => setUiState(p => ({ ...p, showShareMenu: false })),
    'session-share-menu'
  );

  // --- Back Button Logic (Stack Priority for non-history managed UI) ---
  useEffect(() => {
    const handleSessionBackPress = (e: Event) => {
      const currentUi = uiStateRef.current;
      const currentSession = sessionRef.current;
      const currentLocalUi = localUiStateRef.current;

      // 0. Photo Preview (Highest Priority - Local State)
      if (currentLocalUi?.isPhotoPreviewOpen) {
        currentLocalUi.onClosePhotoPreview();
        e.stopImmediatePropagation();
        return;
      }


      // 0.2 Texture Mapper / Scanner
      // [Migrated] 已由各自元件內部的 useModalBackHandler 管理：
      // - PhotoScanner: 'session-scanner'
      // - TextureMapper: 'session-texture-mapper'
      // App.tsx 的 hasActiveModals() 檢查會阻止此處理器在它們開啟時觸發

      // Note: ScreenshotModal, ColumnConfigEditor, GameSettings, AddColumnModal, 
      // SessionBackgroundModal, and SessionExitModal are now managed internally by useModalBackHandler.
      // because App.tsx checks hasActiveModals(), this listener won't be called if they are open.

      // Note: ScreenshotModal and ColumnConfigEditor are managed internally by their own hooks.
      // because App.tsx checks hasActiveModals(), this listener won't be called if they are open.

      // Everyone in an active multiplayer room must end the room from the
      // connection menu before leaving the score sheet. Inner local UI, such
      // as photo preview, stays dismissible.
      if (isMultiplayerRoomActiveRef.current) {
        showToast({ message: t('multiplayer_exit_requires_disconnect'), type: 'warning' });
        e.stopImmediatePropagation();
        return;
      }

      // 10. Default: Open Exit Confirmation
      // Check if we need to confirm or just exit
      // The location alone is not asked about, since it is often set during setup.
      if (sessionHasPlayData(currentSession)) {
        setUiState(p => ({ ...p, isSessionExitModalOpen: true }));
      } else {
        onExitRef.current(); // Use Ref
      }
    };

    // [Important] Use capture phase to intercept before children (like ColumnConfigEditor) 
    // IF we are handling a high-priority modal.
    window.addEventListener('app-back-press', handleSessionBackPress, { capture: true });
    return () => window.removeEventListener('app-back-press', handleSessionBackPress, { capture: true });
  }, [setUiState]); // Removed onExit to keep listener stable


  // --- Event Handlers ---

  const handleGlobalClick = () => {
    setUiState(p => ({ ...p, editingCell: null, editingPlayerId: null, previewValue: 0 }));
  };

  const handleCellClick = (playerId: string, colId: string, e: React.MouseEvent) => {
    e.stopPropagation();

    if (uiState.editingCell?.playerId === playerId && uiState.editingCell?.colId === colId) {
      setUiState(p => ({ ...p, editingCell: null, previewValue: 0 }));
    } else {
      setUiState(p => ({
        ...p,
        editingCell: { playerId, colId },
        editingPlayerId: null,
        previewValue: getInitialScoreInputPreviewValue(session, inputTemplate, { playerId, colId }),
        overwriteMode: true,
      }));
    }
  };

  const handlePlayerHeaderClick = (playerId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (uiState.editingPlayerId === playerId) {
      setUiState(p => ({ ...p, editingPlayerId: null, previewValue: 0 }));
    } else {
      setUiState(p => ({ ...p, editingPlayerId: playerId, editingCell: null, previewValue: 0 }));
    }
  };

  const handleColumnHeaderClick = (e: React.MouseEvent, col: ScoreColumn) => {
    e.stopPropagation();
    if (!uiState.isEditMode) return;
    setUiState(p => ({ ...p, editingCell: null, editingPlayerId: null, editingColumn: col, previewValue: 0 }));
  };

  const handleTitleDraftChange = (draft: string) => { titleDraftRef.current = draft; };

  /**
   * Blur and Enter let the history entry close in the effect cleanup. Header
   * buttons pass `beforeAction`: the entry is consumed first and the returned
   * promise settles after that Back, so a header action that opens another
   * history-managed panel cannot overtake it and leave a stale entry.
   */
  const handleTitleSubmit = (newTitle: string, { beforeAction = false }: { beforeAction?: boolean } = {}): Promise<void> => {
    const isTitleOnTop = getTopModalId() === 'session-title-edit';
    if (!commitTitle(newTitle)) return Promise.resolve();
    if (!beforeAction || !isTitleOnTop) return Promise.resolve();
    return closeTitleHistory(1, { waitForPopstate: true });
  };

  // [Updated] Simplified Logic: Only update if name actually changed.
  const handlePlayerNameSubmit = (playerId: string, newName: string, moveNext: boolean = false, linkedId?: string) => {
    const finalName = newName?.trim() ?? '';
    const currentPlayer = session.players.find(p => p.id === playerId);

    if (currentPlayer) {
      // Check if name changed physically
      const nameChanged = currentPlayer.name !== finalName;
      let finalLinkedId = linkedId;

      // Auto-Link Logic: Only runs if NO explicit linkedId provided AND name actually changed.
      if (!finalLinkedId) {
        if (nameChanged && finalName) {
          // If name changed, try to find a match or generate new
          const matchedRecord = (allSavedPlayers ?? savedPlayers).find(h => h.name.toLowerCase() === finalName.toLowerCase());
          if (matchedRecord) {
            finalLinkedId = matchedRecord.id;
          } else {
            // New player input -> Generate UUID
            // We removed the regex check. If user types "Player 1" (changing it from something else, or re-typing it), it becomes a custom entity.
            finalLinkedId = generateId(DATA_LIMITS.ID_LENGTH.DEFAULT);
          }
        } else {
          // If name DID NOT change, keep the existing ID (don't generate a new one)
          // This prevents "Next" button from turning a default placeholder into a custom entity.
          finalLinkedId = currentPlayer.linkedPlayerId;
        }
      }

      // Check if link changed (e.g. from undefined to uuid)
      const linkChanged = currentPlayer.linkedPlayerId !== finalLinkedId;
      const wasExplicitlySelected = linkedId !== undefined;
      const nextIsIdentityManuallySet = resolveManualIdentityFlag(
        currentPlayer,
        finalName,
        finalLinkedId,
        wasExplicitlySelected
      );
      const manualIdentityChanged = currentPlayer.isIdentityManuallySet !== nextIsIdentityManuallySet;

      if (nameChanged || linkChanged || manualIdentityChanged) {
        const players = session.players.map(p => {
          if (p.id === playerId) {
            return {
              ...p,
              name: finalName,
              linkedPlayerId: finalLinkedId,
              isIdentityManuallySet: nextIsIdentityManuallySet
            };
          }
          return p;
        });

        onUpdateSession({ ...session, players });

        // Update library list if it's a manual entry AND has a valid linked ID
        if (finalName && !linkedId && finalLinkedId) {
          onUpdateSavedPlayer(finalName, finalLinkedId);
        }
      }
    }

    if (moveNext) {
      setUiState(p => ({ ...p, isInputFocused: false }));
      navigation.moveNext(playerId);
    }
  };

  const handleSaveColumn = async (updates: Partial<ScoreColumn>, assignment?: ColumnModeAssignment) => {
    if (!uiState.editingColumn) return;
    const colId = uiState.editingColumn.id;
    const modeEdit = assignment && (assignment.requiredModeIds.length > 0 || !template.columns.some(col => col.id === colId));
    if (modeEdit) {
      try {
        await onUpdateTemplate(saveModeColumn(template, uiState.editingColumn, updates, assignment));
        void props.onModesAssigned?.(assignment.requiredModeIds);
        setUiState(p => ({ ...p, editingColumn: null, editingCell: null, editingPlayerId: null }));
      } catch {
        showToast({ message: modeEditor.error('saveFailed'), type: 'error' });
      }
      return;
    }

    if (updates.copySource && updates.name !== updates.copySource.generatedName) updates = { ...updates, copySource: undefined };
    const nextTemplate = { ...template, columns: template.columns.map(col => col.id === colId ? { ...col, ...updates } : col) };

    // [New] Data Copy Logic (Single <=> Multi)
    // Perform copy ONLY when mode is explicitly toggled.
    const prevIsMulti = !!uiState.editingColumn.isMultiSelect;
    const nextIsMulti = updates.isMultiSelect; // DO NOT use !! yet to avoid false-positives for undefined

    if (nextIsMulti !== undefined && nextIsMulti !== prevIsMulti) {
      const nextColumn: ScoreColumn = { ...uiState.editingColumn, ...updates };

      const updatedPlayers = session.players.map(p => {
        const score = p.scores[colId];
        if (!score) return p;

        const newScore = { ...score };
        if (nextIsMulti) {
          // Single -> Multi: Copy optionId to multiOptionIds list
          const currentMulti = newScore.multiOptionIds || [];
          if (currentMulti.length === 0 && newScore.optionId) {
            newScore.multiOptionIds = [newScore.optionId];
            // Sync parts to ensure numeric total is correct for the new mode
            newScore.parts = syncPartsFromIds(nextColumn, newScore.multiOptionIds);
          }
        } else {
          // Multi -> Single: Copy first element of multiOptionIds to optionId
          const currentMulti = newScore.multiOptionIds || [];
          if (!newScore.optionId && currentMulti.length > 0) {
            newScore.optionId = currentMulti[0];
            // Sync parts to ensure numeric total is correct for the new mode
            newScore.parts = syncPartsFromIds(nextColumn, [newScore.optionId]);
          }
        }
        return { ...p, scores: { ...p.scores, [colId]: newScore } };
      });
      onUpdateSession({ ...session, players: updatedPlayers });
    }

    onUpdateTemplate(nextTemplate);
    setUiState(p => ({ ...p, editingColumn: null, editingCell: null, editingPlayerId: null }));
  };

  /** Expansion list edits from the editor's picker are stored at once, apart from the row being edited. */
  const handleModeOptionsChange = async (change: ModeOptionsChange): Promise<GameTemplate | undefined> => {
    const next = change.type === 'save'
      ? saveModeOptions(template, change.options)
      : deleteModeOption(template, change.id, change.keepRows);
    try {
      await onUpdateTemplate(next);
      return next;
    } catch {
      showToast({ message: modeEditor.error('saveFailed'), type: 'error' });
      return undefined;
    }
  };

  const handleDeleteColumn = async (columnId: string) => {
    const modes = template.scoreboardModes;
    const columns = template.columns.filter(column => column.id !== columnId);
    const conditional = modes?.columns.filter(entry => entry.column.id !== columnId);
    if (columns.length !== template.columns.length || conditional?.length !== modes?.columns.length) {
      const nextTemplate = {
        ...template, columns,
        scoreboardModes: modes && conditional && { ...modes, columns: conditional },
      };
      // Deleting can only remove an ambiguity; an uncovered combination becomes direct point entry.
      try {
        await onUpdateTemplate(nextTemplate);
      } catch {
        showToast({ message: modeEditor.error('saveFailed'), type: 'error' });
        return;
      }
    }
    setUiState(p => ({ ...p, editingColumn: null }));
  };

  const handleAddBlankColumn = () => {
    // 獲取上次使用的單位作為預設值，若無則根據語系初始化
    const lastUnit = localStorage.getItem('sm_pref_standard_unit') ?? t('col_default_unit_pts');

    const newCol: ScoreColumn = {
      id: generateId(DATA_LIMITS.ID_LENGTH.DEFAULT),
      name: t('col_name_with_index', { n: template.columns.length + 1 }),
      isScoring: true,
      formula: 'a1',
      inputType: 'keypad',
      rounding: 'none',
      unit: lastUnit
    };
    if (props.canConfigureModes) {
      setUiState(p => ({ ...p, isAddColumnModalOpen: false, editingColumn: newCol }));
      return;
    }
    onUpdateTemplate({ ...template, columns: [...template.columns, newCol] });
    showToast({ message: t('toast_add_column_success'), type: 'success' });
  };

  const handleCopyColumns = (selectedIds: string[]) => {
    const taken = new Set(getDefinedColumns(template).map(column => column.name));
    const newColumns = selectedIds.map(idToCopy => {
      const original = inputTemplate.columns.find(c => c.id === idToCopy);
      if (!original) return null;
      const newColumn = JSON.parse(JSON.stringify(original));
      newColumn.id = generateId(DATA_LIMITS.ID_LENGTH.DEFAULT);
      const copy = makeCopyName(original.name, taken, t('col_copy_suffix'), t('col_copy_suffix_numbered'));
      newColumn.name = copy.name;
      taken.add(copy.name);
      // Offer the original name back (for an expansion to replace it) only when that item exists.
      const sourceName = taken.has(copy.base) ? copy.base : original.name;
      if (props.canConfigureModes) newColumn.copySource = { name: sourceName, generatedName: newColumn.name };
      return newColumn;
    }).filter((c): c is ScoreColumn => c !== null);

    if (newColumns.length > 0) {
      // A single copy can be assigned to an expansion before any row is added.
      if (props.canConfigureModes && newColumns.length === 1) {
        setUiState(p => ({ ...p, isAddColumnModalOpen: false, editingColumn: newColumns[0] }));
        return;
      }
      onUpdateTemplate({ ...template, columns: [...template.columns, ...newColumns] });
      showToast({ message: t('toast_copy_columns_success', { count: newColumns.length }), type: 'success' });
    }
  };

  const handleScreenshotRequest = useCallback((mode: 'full' | 'simple') => {
    setUiState(p => ({ ...p, showShareMenu: false }));
  }, [setUiState]);

  // [New] Game Settings Handlers
  const handleOpenGameSettings = () => {
    // Only allow opening if in edit mode (consistent with other edit features)
    if (!uiState.isEditMode) return;
    setUiState(p => ({ ...p, isGameSettingsOpen: true }));
  };

  const handleSaveGameSettings = (updates: Partial<GameTemplate>) => {
    onUpdateTemplate({ ...template, ...updates });
    setUiState(p => ({ ...p, isGameSettingsOpen: false }));

    // [Feature] Auto-backfill history BGG IDs if bggId is updated (Scenario A)
    if (updates.bggId) {
      bgStatsEntityService.updateHistoryByTemplateId(updates.bggId, template.id)
        .then(count => {
          if (count > 0) {
            showToast({ message: t('toast_sync_bgg_success', { count }), type: 'info' });
          }
        });
    }
  };

  // Buttons and boundary gestures share these actions and their history lifecycle.
  const handleOpenToolbox = useCallback(async () => {
    if (pendingToolboxHistoryRef.current) await pendingToolboxHistoryRef.current;
    const currentUi = uiStateRef.current;
    if (currentUi.editingCell !== null || currentUi.editingPlayerId !== null) {
      const pending = closeInputHistory(1, { waitForPopstate: true });
      pendingToolboxHistoryRef.current = pending;
      setUiState(p => ({ ...p, editingCell: null, editingPlayerId: null, previewValue: 0 }));
      await pending;
      if (pendingToolboxHistoryRef.current === pending) pendingToolboxHistoryRef.current = null;
    }
    setUiState(p => p.isToolboxOpen ? p : ({
      ...p, isToolboxOpen: true, editingCell: null, editingPlayerId: null, previewValue: 0,
    }));
  }, [closeInputHistory, setUiState]);

  const handleCloseToolbox = useCallback(() => {
    const currentUi = uiStateRef.current;
    if (!currentUi.isToolboxOpen) return;
    if (!sessionState.isShortList) {
      const steps = currentUi.editingCell !== null || currentUi.editingPlayerId !== null ? 2 : 1;
      const pending = closeToolboxHistory(steps);
      pendingToolboxHistoryRef.current = pending;
      void pending.then(() => {
        if (pendingToolboxHistoryRef.current === pending) pendingToolboxHistoryRef.current = null;
      });
    }
    setUiState(p => ({ ...p, isToolboxOpen: false, editingCell: null, editingPlayerId: null, previewValue: 0 }));
  }, [closeToolboxHistory, sessionState.isShortList, setUiState]);

  const handleToggleToolbox = useCallback(() => {
    if (uiStateRef.current.isToolboxOpen) handleCloseToolbox();
    else void handleOpenToolbox();
  }, [handleCloseToolbox, handleOpenToolbox]);

  return {
    handleGlobalClick,
    handleCellClick,
    handlePlayerHeaderClick,
    handleColumnHeaderClick,
    handleTitleSubmit,
    handleTitleDraftChange,
    titleEditTapGuard,
    handlePlayerNameSubmit,
    handleSaveColumn,
    handleDeleteColumn,
    handleModeOptionsChange,
    describeModeAssignment: modeEditor.describe,
    handleAddBlankColumn,
    handleCopyColumns,
    handleScreenshotRequest,
    // [New] Export settings handlers
    handleOpenGameSettings,
    handleSaveGameSettings,
    handleToggleToolbox, // Export new handler
    handleOpenToolbox,
    handleCloseToolbox,
    // [Updated] Expose unified moveNext
    moveToNext: () => navigation.moveNext(),
    // [New] Expose Joystick Actions
    moveToNextPlayer: navigation.moveToNextPlayer,
    moveToPrevPlayer: navigation.moveToPrevPlayer,
    shareMenuZIndex // [NEW] Export for SessionView to use
  };
};
