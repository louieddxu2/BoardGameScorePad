
import React, { useCallback, useMemo, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import { GameSession, GameTemplate } from '../../types';
import { useSessionState } from './hooks/useSessionState';
import { useSessionTemplateApplication } from './hooks/useSessionTemplateApplication';
import { measureSessionScreenshotLayout, useSessionGridAlignment, useSessionItemWidth } from './hooks/useSessionGridLayout';
import { useSessionEvents } from './hooks/useSessionEvents';
import { useSessionMedia } from './hooks/useSessionMedia';
import { useSessionTouchDiagnostics, useSessionScoreHandlers } from './hooks/useSessionTouchDiagnostics';
import { useSessionAiFeedback } from './hooks/useSessionAiFeedback';
import { buildSessionDialogViews } from './parts/buildSessionDialogViews';
import type { SessionViewProps } from './sessionViewTypes';
import { useToast } from '../../hooks/useToast';
import { useConfirm } from '../../hooks/useConfirm';
import { useSessionTranslation } from '../../i18n/session';
import { useCommonTranslation } from '../../i18n/common';

// Parts
import SessionHeader from './parts/SessionHeader';
import ScoreGrid from './parts/ScoreGrid';
import TotalsBar from './parts/TotalsBar';
import SessionViewportDiagnostics from './parts/SessionViewportDiagnostics';
import InputPanel from './parts/InputPanel';
// Modals
import ScreenshotModal from './modals/ScreenshotModal';
import { useSessionAiTools } from './hooks/useSessionAiTools';
import { useSessionDockLayout } from './hooks/useSessionDockLayout';
import { buildSessionHeaderActions } from './parts/buildSessionHeaderActions';
import HistoryPhotoStrip from '../history/HistoryPhotoStrip';
import { useToolboxBoundaryGesture } from '../../hooks/useToolboxBoundaryGesture';
import { createPlayerSessionCapabilities, hostSessionCapabilities } from '../../features/multiplayer/sessionCapabilities';
import { multiplayerSessionManager } from '../../features/multiplayer/multiplayerSessionManager';
import { routeMultiplayerSessionUpdate } from '../../features/multiplayer/multiplayerSessionUpdateRouter';
import { useSessionRules } from '../../features/game-rules/hooks/useSessionRules';
import { getEnabledModeNames, resolveScoreboardModes } from '../../utils/scoreboardModes';
import { useSessionScoreboardModes } from './hooks/useSessionScoreboardModes';
import ScoreboardModeBar from './parts/ScoreboardModeBar';
import { usePhotoScoring } from '../../features/board-photo/usePhotoScoring';
import { canOfferPhoto } from '../../features/photo-scoring/photoEligibility';

const PhotoScorePanel = import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  ? React.lazy(() => import('../../features/photo-scoring/PhotoScorePanel'))
  : null;

const SessionView: React.FC<SessionViewProps> = (props) => {
  const { template, zoomLevel, baseImage } = props;
  const { t: tSession } = useSessionTranslation();
  const { t: tCommon } = useCommonTranslation();

  const aiTools = useSessionAiTools();
  const {
    isOnlineSearchOpen, setIsOnlineSearchOpen, isAiPromptOpen, setIsAiPromptOpen, isAdvancedAiOpen,
    setIsAdvancedAiOpen, advancedInitialFiles, setAdvancedInitialFiles, aiGenerator, aiSimpleGenerator,
    elapsedTime, isAiWorking,
  } = aiTools;
  const [multiplayerPreviewIndex, setMultiplayerPreviewIndex] = React.useState(-1);
  const [scoringPhoto, setScoringPhoto] = useState(false);
  const manager = props.multiplayerManager ?? multiplayerSessionManager;
  const [managedRoomState, setManagedRoomState] = React.useState(() => props.multiplayerRoomId ? manager.get(props.multiplayerRoomId) : null);
  const session = managedRoomState?.session ?? props.session;
  const activeModes = useMemo(() => resolveScoreboardModes(template, session.enabledModeIds), [template, session.enabledModeIds]);

  const handleTemplateUpdate = React.useCallback(async (nextTemplate: GameTemplate) => {
    // The parent template save derives its session result from props.session,
    // which may lag behind the managed room's latest participant inputs.
    const previousSession = props.session;
    const previousTemplate = template;
    const result = await props.onUpdateTemplate(nextTemplate);
    const roomId = props.multiplayerRoomId;
    const runtime = managedRoomState?.runtime;
    if (!roomId || !runtime || runtime.role !== 'host' || !result.session) return result;

    const snapshot = await runtime.controller.applyLocalBoard(result.template, result.session, previousSession, previousTemplate);
    if (snapshot) {
      props.onUpdateSession(snapshot.session, { alreadyPersisted: true });
      manager.publishSession(roomId, snapshot.session);
      return { ...result, session: snapshot.session };
    }
    return result;
  }, [managedRoomState?.runtime, manager, props.multiplayerRoomId, props.onUpdateTemplate, props.onUpdateSession, props.session, template]);

  const sessionState = useSessionState({ ...props, session, template: activeModes.template, onUpdateTemplate: handleTemplateUpdate });
  const gameRules = useSessionRules(template.bggId);
  const [isToolboxInputFocused, setIsToolboxInputFocused] = useState(false);
  const ownCapabilities = useMemo(() => {
    if (props.multiplayerCapabilities) return props.multiplayerCapabilities;
    const player = session.players[multiplayerPreviewIndex];
    return player ? createPlayerSessionCapabilities(player.id) : hostSessionCapabilities;
  }, [props.multiplayerCapabilities, session.players, multiplayerPreviewIndex]);
  const viewPhoto = (photoId: string) => sessionState.setUiState(p => ({
    ...p, isPhotoGalleryOpen: true, galleryParams: { mode: 'default', initialPhotoId: photoId, entryMode: 'direct-lightbox' },
  }));
  const photoScoring = usePhotoScoring({
    session, template, capabilities: ownCapabilities,
    onUpdate: (next, mediaOnly) => handleSessionUpdate(next, mediaOnly),
    onView: viewPhoto,
    onTaken: playerId => {
      // On to the next player's total, where the next photo starts; closed after the last one.
      const next = session.players[session.players.findIndex(player => player.id === playerId) + 1];
      const opens = next && !photoScoring.reading.has(next.id) && ownCapabilities.canEditTotal(next.id);
      sessionState.setUiState(p => ({ ...p, editingCell: opens ? { playerId: next.id, colId: '__TOTAL__' } : null, overwriteMode: true }));
    },
  });
  const { capabilities } = photoScoring;
  const { handleRowsMoved, modeOptions, modeItemRanks, baseRowNames, modeLabels, gridModes, handleModeSelect, handleGroupSelect, enableModes } = useSessionScoreboardModes({
    template, session, activeModes, canManageSession: capabilities.canManageSession,
    setUiState: sessionState.setUiState,
    applyModeIds: (ids, play) => handleSessionUpdate({ ...play, enabledModeIds: ids }),
    saveTemplate: handleTemplateUpdate,
  });
  const displayTemplate = activeModes.template;
  const canConfigureModes = capabilities.canEditTemplate && !template.hasImage &&
    !template.imageId && !template.cloudImageId && !template.globalVisuals && !baseImage;
  const multiplayerPreviewLabel = capabilities.role === 'host'
    ? 'Multiplayer test: host'
    : `Multiplayer test: player ${session.players.findIndex(player => player.id === capabilities.playerId) + 1}`;
  const multiplayerPreviewPlayerNumber = capabilities.role === 'player'
    ? session.players.findIndex(player => player.id === capabilities.playerId) + 1
    : null;
  const { setUiState, keyboardOffset, isKeyboardOpen, closeFocusedTextEntry } = sessionState;
  const { panelDockOffset, occupiedBottom } = useSessionDockLayout({
    keyboardOffset,
    isKeyboardOpen,
    isInputFocused: sessionState.uiState.isInputFocused,
    isToolboxInputFocused,
    panelHeight: sessionState.panelHeight,
  });

  // No special local state needed for photo preview anymore
  const eventHandlers = useSessionEvents({
    ...props,
    session,
    inputTemplate: displayTemplate,
    canConfigureModes,
    onModesAssigned: enableModes,
    onUpdateTemplate: handleTemplateUpdate,
    isMultiplayerRoomActive: Boolean(props.multiplayerRoomId),
  }, sessionState);

  // Media Logic
  const media = useSessionMedia({
    session,
    template,
    baseImage,
    onUpdateSession: next => handleSessionUpdate(next, true),
    onUpdateTemplate: handleTemplateUpdate,
    onUpdateImage: props.onUpdateImage,
    setUiState,
    isEditMode: sessionState.uiState.isEditMode
  });

  const { showToast } = useToast();
  const { confirm } = useConfirm();

  const handleResetScores = useCallback(async () => {
    if (isAiWorking || !capabilities.canManageSession) return;
    if (await confirm({
      title: tSession('session_reset_confirm_title'),
      message: tSession('session_reset_confirm_msg'),
      confirmText: tCommon('reset'),
      isDangerous: true
    })) {
      props.onResetScores();
      setUiState(p => ({ ...p, editingCell: null, editingPlayerId: null, previewValue: 0 }));
    }
  }, [capabilities.canManageSession, confirm, isAiWorking, props.onResetScores, setUiState, tCommon, tSession]);

  React.useEffect(() => {
    const roomId = props.multiplayerRoomId;
    if (!roomId) {
      setManagedRoomState(null);
      return undefined;
    }
    const refresh = () => setManagedRoomState(manager.get(roomId));
    manager.attachView(roomId);
    const unsubscribe = manager.subscribe(refresh);
    refresh();
    return () => {
      unsubscribe();
      manager.detachView(roomId);
    };
  }, [manager, props.multiplayerRoomId]);

  const handleSessionUpdate = useCallback(async (nextSession: GameSession, mediaOnly = false) => {
    const roomId = props.multiplayerRoomId;
    const runtime = managedRoomState?.runtime;
    if (!roomId || !runtime) {
      props.onUpdateSession(nextSession);
      return;
    }
    const claimedPlayerIds = props.multiplayerCapabilities?.playerIds ??
      (props.multiplayerCapabilities?.playerId ? [props.multiplayerCapabilities.playerId] : []);
    const canonical = await routeMultiplayerSessionUpdate({
      previous: session,
      next: nextSession,
      runtime,
      claimedPlayerIds,
      mediaOnly,
    });
    if (canonical) {
      props.onUpdateSession(canonical, { alreadyPersisted: true });
    }
  }, [managedRoomState?.runtime, props.multiplayerCapabilities, props.multiplayerRoomId, props.onUpdateSession, session]);

  const {
    editingCell,
    editingPlayerId,
    editingColumn,
    isEditingTitle,
    isAddColumnModalOpen,
    showShareMenu,
    screenshotModal,
    isInputFocused,
    isEditMode,
    previewValue,
    isPhotoGalleryOpen,
    isImageUploadModalOpen,
    isScannerOpen,
    isTextureMapperOpen,
    isGameSettingsOpen, // [New]
    isToolboxOpen
  } = sessionState.uiState;

  const isPanelOpen = editingCell !== null || editingPlayerId !== null;
  const isTotalsBarHidden = isInputFocused || isEditingTitle; // Shared by TotalsBar and its empty-score hint
  const showModeBar = modeOptions.length > 0 && !isAiWorking;

  const isInputInterfaceOpen =
    scoringPhoto ||
    photoScoring.isOpen ||
    editingCell !== null ||
    editingPlayerId !== null ||
    editingColumn !== null ||
    isEditingTitle ||
    isInputFocused ||
    isToolboxInputFocused ||
    isAddColumnModalOpen ||
    isGameSettingsOpen ||
    isImageUploadModalOpen ||
    isPhotoGalleryOpen ||
    isScannerOpen ||
    isTextureMapperOpen ||
    screenshotModal.isOpen ||
    sessionState.uiState.isScoreDisplayOpen ||
    showShareMenu;

  const canAutoOpenToolbox = !!baseImage || displayTemplate.columns.length >= 5;

  React.useEffect(() => {
    if (!isToolboxOpen) setIsToolboxInputFocused(false);
  }, [isToolboxOpen]);

  useToolboxBoundaryGesture({
    scrollContainerRef: sessionState.tableContainerRef,
    isToolboxOpen,
    canAutoOpenToolbox,
    isInputInterfaceOpen,
    onAutoOpen: eventHandlers.handleOpenToolbox,
    onAutoClose: eventHandlers.handleCloseToolbox,
  });

  const { sessionSurfaceRef, touchDiagnosticStateRef } = useSessionTouchDiagnostics(sessionState.uiState);

  // Winners Logic - Use pre-calculated winners from session to stabilize references
  const winners = useMemo(() => session.winnerIds || [], [session.winnerIds]);

  const isScoresEmpty = useMemo(() => {
    return session.players.every(p => {
      if (!p.scores) return true;
      return Object.values(p.scores).every(scoreData => {
        if (!scoreData) return true;
        return !scoreData.parts || scoreData.parts.length === 0;
      });
    });
  }, [session.players]);

  const leftColWidth = useSessionItemWidth(session.players.length);

  const { handleApplyTemplate, handleAiSuccess } = useSessionTemplateApplication({
    session,
    template,
    onUpdateTemplate: handleTemplateUpdate,
    onUpdateSession: handleSessionUpdate,
    setIsOnlineSearchOpen,
    setIsAiPromptOpen,
    showToast,
    tSession,
  });

  useSessionAiFeedback({ aiGenerator, aiSimpleGenerator, isAiPromptOpen, showToast, tSession });

  const { handleCellClickSafe, handleColumnHeaderClickSafe } = useSessionScoreHandlers({
    touchDiagnosticStateRef, isAiWorking, template: displayTemplate, capabilities, eventHandlers,
    onRequestMultiplayerPlayerClaim: props.onRequestMultiplayerPlayerClaim
  });

  // Prepare Overlay Data for Photo Gallery
  const overlayData = useMemo(() => ({
    gameName: session.name || template.name, // [Identity Upgrade] Use Session Name
    date: session.startTime,
    players: session.players,
    columns: displayTemplate.columns,
    winners: winners,
    scoringRule: session.scoringRule,
    expansions: getEnabledModeNames(template, activeModes.enabled),
  }), [session.name, template, session.startTime, session.players, displayTemplate.columns, winners, session.scoringRule, activeModes.enabled]);

  const handleScreenshotRequest = useCallback((mode: 'full' | 'simple') => {
    const measuredLayout = measureSessionScreenshotLayout(displayTemplate.columns);
    if (!measuredLayout) {
      showToast({ message: tSession('photo_msg_capture_fail'), type: 'error' });
      return;
    }

    setUiState(p => ({
      ...p,
      editingCell: null,
      editingPlayerId: null,
      previewValue: 0,
      screenshotModal: { isOpen: true, mode, layout: measuredLayout }
    }));

  }, [setUiState, showToast, displayTemplate.columns]);

  useSessionGridAlignment(sessionState);

  const headerActions = buildSessionHeaderActions({
    capabilities, playerCount: session.players.length, setUiState, setMultiplayerPreviewIndex,
  });

  const dialogViews = buildSessionDialogViews({
    props, session, template, displayTemplate, canConfigureModes, baseImage, sessionState, setUiState, eventHandlers, media,
    isOnlineSearchOpen, setIsOnlineSearchOpen, isAiPromptOpen, setIsAiPromptOpen, isAdvancedAiOpen,
    setIsAdvancedAiOpen, advancedInitialFiles, setAdvancedInitialFiles, aiSimpleGenerator, aiGenerator,
    elapsedTime, handleApplyTemplate, handleAiSuccess, handleTemplateUpdate, overlayData, confirm, tSession, tCommon
  });

  return (
    <div 
      ref={sessionSurfaceRef}
      data-session-surface="true"
      className="flex flex-col h-full bg-app-bg text-txt-primary overflow-hidden relative"
      style={{
        '--internal-panel-height': isPanelOpen ? `${sessionState.panelHeight}` : '0px',
        '--totals-bar-height': '40px'
      } as React.CSSProperties}
    >
      {/* --- Modals --- */}

      {dialogViews.onlineSearch}

      {dialogViews.simpleAiPrompt}

      {dialogViews.advancedAiPrompt}

      {dialogViews.exit}

      {dialogViews.photoGallery}

      {PhotoScorePanel && scoringPhoto && capabilities.canUseMediaTools && (
        <React.Suspense fallback={null}>
          <PhotoScorePanel key={session.id} session={session} template={template} capabilities={capabilities}
            onApply={handleSessionUpdate} onClose={() => setScoringPhoto(false)} />
        </React.Suspense>
      )}

      {photoScoring.view}

      {dialogViews.camera}

      {dialogViews.imageFlow}

      {dialogViews.background}

      {dialogViews.gameSettings}

      {dialogViews.columnEditor}

      {dialogViews.addColumn}

      {dialogViews.scoreDisplay}

      {/* Hidden inputs for photos */}
      <input ref={media.photoInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={media.handlePhotoSelect} />
      <input ref={media.galleryInputRef} type="file" accept="image/*" className="hidden" onChange={media.handlePhotoSelect} />

      {/* --- Main UI --- */}
      <SessionHeader
        templateName={session.name || template.name} // [Identity Upgrade] Use Session Name if available
        isEditingTitle={isEditingTitle}
        showShareMenu={showShareMenu}
        shareMenuZIndex={eventHandlers.shareMenuZIndex} // [NEW] Pass dynamic zIndex
        screenshotActive={screenshotModal.isOpen}
        isEditMode={isEditMode && capabilities.canEditTemplate}
        canEditTemplate={capabilities.canEditTemplate}
        canUseMediaTools={capabilities.canUseMediaTools}
        onCycleMultiplayerPreview={headerActions.onCycleMultiplayerPreview}
        multiplayerPreviewLabel={multiplayerPreviewLabel}
        multiplayerPreviewPlayerNumber={multiplayerPreviewPlayerNumber}
        onOpenMultiplayerRoom={capabilities.role === 'host' ? props.onOpenMultiplayerRoom : undefined}
        onOpenMultiplayerParticipantRoom={capabilities.role === 'player' ? props.onOpenMultiplayerParticipantRoom : undefined}
        multiplayerConnectionStatus={managedRoomState?.status}
        multiplayerRoutes={managedRoomState?.routes}
        multiplayerConnectionCount={managedRoomState?.role === 'host' ? managedRoomState.connectionCount : undefined}
        multiplayerBoardSyncStatus={managedRoomState?.role === 'host' ? managedRoomState.boardSyncStatus : undefined}
        hasVisuals={!!template.globalVisuals}
        hasCloudImage={!!template.cloudImageId && !baseImage}
        onEditTitleToggle={headerActions.onEditTitleToggle}
        onTitleSubmit={eventHandlers.handleTitleSubmit}
        onTitleDraftChange={eventHandlers.handleTitleDraftChange}
        onExit={headerActions.onExit}
        onShareMenuToggle={headerActions.onShareMenuToggle}
        onScreenshotRequest={handleScreenshotRequest}
        onToggleEditMode={headerActions.onToggleEditMode}
        onUploadImage={headerActions.onUploadImage}
        onCloudDownload={media.handleCloudDownload}
        onOpenGallery={headerActions.onOpenGallery}
        onScorePhoto={PhotoScorePanel && !isAiWorking && canOfferPhoto(session, displayTemplate, capabilities) ? async () => {
          const closed = eventHandlers.closeShareMenu(1, { waitForPopstate: true });
          setUiState(p => ({ ...p, showShareMenu: false, editingCell: null, editingPlayerId: null, previewValue: 0 }));
          await closed;
          setScoringPhoto(true);
        } : undefined}
        onTakePhoto={media.openCamera} // Direct call via media hook (sets default)
        photoCount={session.photos?.length || 0}
      />

      <div
        className="flex-1 overflow-hidden relative flex flex-col"
        onClick={eventHandlers.handleGlobalClick}
        {...eventHandlers.titleEditTapGuard}
      >
        {editingPlayerId && isInputFocused && (
          <div
            className="absolute inset-0 z-40 bg-transparent"
            onClick={(e) => {
              e.stopPropagation();
              closeFocusedTextEntry();
            }}
          />
        )}

        <ScoreGrid
          session={session}
          template={gridModes.template}
          editingCell={editingCell}
          editingPlayerId={editingPlayerId}
          onCellClick={handleCellClickSafe}
          onPlayerHeaderClick={(playerId, event) => {
            if (capabilities.role === 'player') {
              props.onRequestMultiplayerPlayerClaim?.(playerId);
              return;
            }
            if (!capabilities.canEditPlayers) return;
            eventHandlers.handlePlayerHeaderClick(playerId, event);
          }}
          canManageParticipantClaims={capabilities.role === 'player'}
          onColumnHeaderClick={(event, column) =>
            handleColumnHeaderClickSafe(event, gridModes.sources.get(column.id)?.column ?? column)}
          // Dragging a row moves it in the whole item table, base and expansion rows alike.
          onUpdateTemplate={capabilities.canEditTemplate ? next => { void handleRowsMoved(next.columns); } : () => undefined}
          onAddColumn={capabilities.canEditTemplate ? eventHandlers.handleAddBlankColumn : () => undefined}
          onOpenBatchAdd={capabilities.canEditTemplate && !isAiWorking ? () => {
            setUiState(prev => ({ ...prev, isAddColumnModalOpen: true }));
          } : undefined}
          onOpenSettings={capabilities.canEditTemplate ? eventHandlers.handleOpenGameSettings : undefined}
          onToggleToolbox={capabilities.canOpenToolbox ? eventHandlers.handleToggleToolbox : undefined}
          isToolboxOpen={capabilities.canOpenToolbox && isToolboxOpen}
          scrollContainerRef={sessionState.tableContainerRef}
          contentRef={sessionState.gridContentRef}
          baseImage={baseImage || undefined}
          isEditMode={isEditMode && capabilities.canEditTemplate}
          zoomLevel={zoomLevel}
          previewValue={previewValue}
          onOpenOnlineSearch={capabilities.canOpenToolbox ? () => setIsOnlineSearchOpen(true) : undefined}
          onOpenAiPrompt={capabilities.canOpenToolbox ? aiTools.handleOpenActiveAiPrompt : undefined}
          aiStatus={aiTools.aiStatus}
          simpleFlashStatus={aiSimpleGenerator.flashStatus}
          simpleGemmaStatus={aiSimpleGenerator.gemmaStatus}
          elapsedTime={elapsedTime}
          panelDockOffset={panelDockOffset}
          canEditScore={capabilities.canEditScore}
          participantClaimCounts={managedRoomState?.role === 'host' ? managedRoomState.participantClaims : undefined}
          editablePlayerIds={capabilities.role === 'player' ? capabilities.playerIds : undefined}
          rulesEntry={gameRules.entry}
          columnModeLabels={modeLabels}
          readingPlayerIds={photoScoring.reading}
          renderModeBar={showModeBar ? width => (
            <ScoreboardModeBar options={modeOptions} itemRanks={modeItemRanks} baseRowNames={baseRowNames} selected={activeModes.enabled}
              readOnly={!capabilities.canManageSession} width={width} onSelect={handleModeSelect} onSelectGroup={handleGroupSelect} />
          ) : undefined}
        />
      </div>
      {gameRules.drawer}

      {isScoresEmpty && (
        <div 
          className={`absolute left-0 right-0 z-40 pointer-events-none transition-all duration-300 ease-in-out ${
            (isTotalsBarHidden || editingCell?.colId === '__TOTAL__' || isToolboxOpen) ? 'opacity-0 scale-95' : 'opacity-100 scale-100'
          }`}
          style={{
            bottom: `calc(${occupiedBottom} + 40px + 8px)`,
            paddingLeft: `${leftColWidth}px`,
            paddingRight: '16px'
          }}
        >
          <div className="w-full p-3 rounded-xl border border-surface-border bg-surface-alt/80 backdrop-blur-sm text-txt-secondary text-xs flex items-center justify-center gap-2 shadow-sm box-border">
            <ArrowDown className="w-4 h-4 text-brand-primary shrink-0 animate-bounce" />
            <span className="leading-relaxed font-semibold">
              {tSession('session_simple_promo_totals_hint')}
            </span>
          </div>
        </div>
      )}

      <div className={isAiWorking ? "pointer-events-none opacity-50 select-none filter grayscale-[20%] transition-all duration-300" : ""}>
        <TotalsBar
          players={session.players}
          winners={winners}
          isPanelOpen={isPanelOpen}
          panelHeight={occupiedBottom}
          scrollRef={sessionState.totalBarScrollRef}
          contentRef={sessionState.totalContentRef}
          isHidden={isTotalsBarHidden}
          template={displayTemplate}
          baseImage={baseImage || undefined}
          editingCell={editingCell}
          previewValue={previewValue}
          onTotalClick={(playerId) => {
            if (isAiWorking) return;
            if (!capabilities.canEditTotal(playerId)) {
              return;
            }
            eventHandlers.handleCellClick(playerId, '__TOTAL__', { stopPropagation: () => { } } as any);
          }}
          onReset={capabilities.canManageSession ? handleResetScores : undefined}
          canEditTotal={capabilities.canEditTotal}
          zoomLevel={zoomLevel}
          scoringRule={session.scoringRule}
          readingPlayerIds={photoScoring.reading}
        />
      </div>

      <InputPanel
        sessionState={sessionState}
        eventHandlers={eventHandlers}
        session={session}
        template={activeModes.template}
        modeLabel={editingCell ? modeLabels?.get(editingCell.colId)?.description : undefined}
        savedPlayers={props.savedPlayers} // Updated Prop Name
        allSavedPlayers={props.allSavedPlayers}
        onUpdateSession={handleSessionUpdate}
        onUpdateSavedPlayer={props.onUpdateSavedPlayer} // Updated Prop Name
        onTakePhoto={capabilities.canUseMediaTools ? media.openScoreCamera : undefined}
        onScreenshotRequest={capabilities.canUseMediaTools ? handleScreenshotRequest : undefined}
        onShowScores={() => setUiState(prev => ({ ...prev, isScoreDisplayOpen: true }))}
        isVoiceEnabled={props.isVoiceEnabled}
        onToggleVoice={props.onToggleVoice}
        bottomOffset={panelDockOffset}
        canEditScore={capabilities.canEditScore}
        canEditTotal={capabilities.canEditTotal}
        canEditPlayers={capabilities.canEditPlayers}
        mediaOnlyTools={capabilities.role === 'player'}
        onToolboxInputFocusChange={setIsToolboxInputFocused}
        onPhotoScore={photoScoring.open}
        readingPlayerIds={photoScoring.reading}
        toolboxTopContent={session.photos?.length ? (
          <HistoryPhotoStrip
            photoIds={session.photos}
            photoContentIds={session.photoContentIds}
            onPhotoClick={viewPhoto}
          />
        ) : undefined}
      />

      <SessionViewportDiagnostics />

      <ScreenshotModal
        isOpen={screenshotModal.isOpen}
        onClose={() => setUiState(p => ({ ...p, screenshotModal: { ...p.screenshotModal, isOpen: false } }))}
        initialMode={screenshotModal.mode}
        session={session}
        template={displayTemplate}
        zoomLevel={zoomLevel}
        layout={screenshotModal.layout}
        baseImage={baseImage || undefined}
        customWinners={winners}
        columnModeLabels={modeLabels}
      />
    </div>
  );
};

export default SessionView;
