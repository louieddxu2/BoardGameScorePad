import { useCallback, useEffect, useRef, useState } from 'react';
import type { ToastMessage } from './useToast';
import type { GameTemplate } from '../types';
import type { useAppData } from './useAppData';
import type { AppTranslationKey } from '../i18n/app';
import { dismissActiveModalsForViewChange } from './useModalBackHandler';
import { multiplayerLocalStore } from '../features/multiplayer/multiplayerLocalStore';
import type { createMultiplayerP2PRuntimeTransport } from '../features/multiplayer/multiplayerP2PRuntimeTransport';
import type { MultiplayerPlayerRoomRuntime } from '../features/multiplayer/multiplayerRoomRuntime';
import { multiplayerSessionManager } from '../features/multiplayer/multiplayerSessionManager';
import type { BootstrapPackageMessage } from '../features/multiplayer/protocol';
import type { EnterActiveSession } from '../utils/activeSessionNavigation';
import { createMultiplayerTabCoordinator, MultiplayerTabClaim } from '../features/multiplayer/multiplayerTabCoordinator';
import { subscribeToSessionDeletion } from '../features/multiplayer/sessionDeletionEvents';
import { db } from '../db';
import { restoreMultiplayerRoomForSession } from '../features/multiplayer/multiplayerRoomRestore';
import { applyMultiplayerParticipantBootstrap, confirmMultiplayerParticipantJoin, ensureMultiplayerParticipantRuntime } from '../features/multiplayer/multiplayerParticipantJoin';
import {
  MULTIPLAYER_UPDATE_ROOM_QUERY_PARAM,
  clearPendingMultiplayerRoomJoin,
  createMultiplayerJoinUrl,
  rememberPendingMultiplayerRoomJoin,
} from '../features/multiplayer/multiplayerJoinResume';

import { useMultiplayerQrJoinLifecycle } from './useMultiplayerQrJoinLifecycle';
import type { ScorePadWindow, ActiveMultiplayerRoom, PendingMultiplayerJoin } from './multiplayerRoomLifecycleTypes';
import { openMultiplayerHostRoom, completeMultiplayerHostRoom } from '../features/multiplayer/multiplayerHostRoomLifecycle';
import { MULTIPLAYER_COMPLETION_RELAY_TTL_MS } from '../features/multiplayer/multiplayerPersistence';

export type { ActiveMultiplayerRoom, PendingMultiplayerJoin } from './multiplayerRoomLifecycleTypes';

const MULTIPLAYER_STATE_CHANGE_EVENT = 'boardgame-scorepad-multiplayer-state-change';

type UseMultiplayerRoomLifecycleOptions = {
  appData: ReturnType<typeof useAppData>;
  enterActiveSession: EnterActiveSession;
  returnToDashboard: () => void;
  showToast: (options: Omit<ToastMessage, 'id'>) => void;
  tApp: (key: AppTranslationKey, params?: Record<string, string | number>) => string;
};

export const useMultiplayerRoomLifecycle = ({
  appData,
  enterActiveSession,
  returnToDashboard,
  showToast,
  tApp,
}: UseMultiplayerRoomLifecycleOptions) => {
  const [activeMultiplayerRoom, setActiveMultiplayerRoom] = useState<ActiveMultiplayerRoom | null>(null);
  const [isMultiplayerRoomModalOpen, setIsMultiplayerRoomModalOpen] = useState(false);
  const [isOpeningMultiplayerRoom, setIsOpeningMultiplayerRoom] = useState(false);
  const [hasMultiplayerRoomOpenError, setHasMultiplayerRoomOpenError] = useState(false);
  const [isMultiplayerParticipantRoomModalOpen, setIsMultiplayerParticipantRoomModalOpen] = useState(false);
  const [pendingMultiplayerJoin, setPendingMultiplayerJoin] = useState<PendingMultiplayerJoin | null>(null);
  const [pendingMultiplayerClaimIds, setPendingMultiplayerClaimIds] = useState<string[] | null>(null);
  const [isJoiningMultiplayer, setIsJoiningMultiplayer] = useState(false);
  const [isMultiplayerTransitioning, setIsMultiplayerTransitioning] = useState(false);
  const [multiplayerVersion, setMultiplayerVersion] = useState(0);

  const appDataRef = useRef(appData);
  const showToastRef = useRef(showToast);
  const tAppRef = useRef(tApp);
  const activeMultiplayerRoomRef = useRef<ActiveMultiplayerRoom | null>(null);
  const pendingMultiplayerJoinRef = useRef<PendingMultiplayerJoin | null>(null);
  const multiplayerJoinStartedRef = useRef<string | null>(null);
  const multiplayerJoinTimeoutRef = useRef<number | null>(null);
  const completionRelayTimeoutsRef = useRef(new Map<string, number>());
  const isJoiningMultiplayerRef = useRef(false);
  const roomModalSessionIdRef = useRef<string | null>(null);
  const roomOpeningRef = useRef<AbortController | null>(null);
  const participantTransportRef = useRef<ReturnType<typeof createMultiplayerP2PRuntimeTransport> | null>(null);
  const tabCoordinatorRef = useRef<ReturnType<typeof createMultiplayerTabCoordinator> | null>(null);
  const activeTabClaimRef = useRef<MultiplayerTabClaim | null>(null);
  const playerRuntimeCreationsRef = useRef(new Map<string, Promise<MultiplayerPlayerRoomRuntime | null>>());

  if (!tabCoordinatorRef.current) tabCoordinatorRef.current = createMultiplayerTabCoordinator();

  appDataRef.current = appData;
  showToastRef.current = showToast;
  tAppRef.current = tApp;

  const setActiveRoom = useCallback((room: ActiveMultiplayerRoom | null) => {
    activeMultiplayerRoomRef.current = room;
    setActiveMultiplayerRoom(room);
  }, []);

  const setPendingJoin = useCallback((join: PendingMultiplayerJoin | null) => {
    pendingMultiplayerJoinRef.current = join;
    setPendingMultiplayerJoin(join);
  }, []);

  const handleCloseMultiplayerRoomModal = useCallback(() => {
    roomModalSessionIdRef.current = null;
    roomOpeningRef.current?.abort();
    setIsMultiplayerRoomModalOpen(false);
    setHasMultiplayerRoomOpenError(false);
  }, []);

  const clearMultiplayerJoinTimeout = useCallback(() => {
    if (multiplayerJoinTimeoutRef.current === null) return;
    window.clearTimeout(multiplayerJoinTimeoutRef.current);
    multiplayerJoinTimeoutRef.current = null;
  }, []);

  const clearRoomUrlQuery = useCallback(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('room') && !url.searchParams.has(MULTIPLAYER_UPDATE_ROOM_QUERY_PARAM)) return;
    if (url.hash.startsWith('#relay=')) url.hash = '';
    url.searchParams.delete('room');
    url.searchParams.delete(MULTIPLAYER_UPDATE_ROOM_QUERY_PARAM);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const rememberPendingRoomJoin = useCallback((roomId: string, hash = '') => {
    try {
      rememberPendingMultiplayerRoomJoin(sessionStorage, roomId, Date.now(), hash);
      (window as ScorePadWindow).__boardGameScorePadMultiplayerJoinRoomId = roomId;
    } catch {
      // Storage can be unavailable in private or embedded browser contexts.
    }
  }, []);

  const clearPendingRoomJoin = useCallback(() => {
    try {
      clearPendingMultiplayerRoomJoin(sessionStorage);
      delete (window as ScorePadWindow).__boardGameScorePadMultiplayerJoinRoomId;
    } catch {
      // Storage can be unavailable in private or embedded browser contexts.
    }
  }, []);

  const resetMultiplayerJoinState = useCallback((roomId: string, options?: { clearActiveRoom?: boolean }) => {
    const ownsStartedJoin = multiplayerJoinStartedRef.current === roomId;
    const ownsPendingJoin = pendingMultiplayerJoinRef.current?.roomId === roomId;
    const ownsActiveRoom = activeMultiplayerRoomRef.current?.roomId === roomId;
    const clearActiveRoom = options?.clearActiveRoom !== false;

    if (ownsStartedJoin || ownsPendingJoin) clearMultiplayerJoinTimeout();
    if (ownsStartedJoin) {
      multiplayerJoinStartedRef.current = null;
      isJoiningMultiplayerRef.current = false;
      setIsJoiningMultiplayer(false);
    }
    if (ownsPendingJoin) setPendingJoin(null);
    if (clearActiveRoom && ownsActiveRoom) setActiveRoom(null);

    if (ownsStartedJoin || ownsPendingJoin || (clearActiveRoom && ownsActiveRoom)) {
      clearPendingRoomJoin();
      clearRoomUrlQuery();
    }
  }, [clearMultiplayerJoinTimeout, clearPendingRoomJoin, clearRoomUrlQuery, setActiveRoom, setPendingJoin]);

  const claimParticipantTab = useCallback((roomId: string) => {
    const claim = tabCoordinatorRef.current!.claim(roomId);
    activeTabClaimRef.current = claim;
    return claim;
  }, []);

  const releaseParticipantTabClaim = useCallback((roomId?: string) => {
    const claim = activeTabClaimRef.current;
    if (!claim || (roomId && claim.roomId !== roomId)) return;
    tabCoordinatorRef.current?.release(claim);
    activeTabClaimRef.current = null;
  }, []);

  useEffect(() => {
    const coordinator = tabCoordinatorRef.current!;
    const unsubscribe = coordinator.subscribe(() => {
      const claim = activeTabClaimRef.current;
      if (!claim || coordinator.isCurrent(claim)) return;

      const roomId = claim.roomId;
      dismissActiveModalsForViewChange(clearRoomUrlQuery);
      participantTransportRef.current?.stop?.();
      participantTransportRef.current = null;
      const managedRoom = multiplayerSessionManager.get(roomId);
      if (managedRoom?.runtime?.role === 'player') managedRoom.runtime.leaveRoom();
      void multiplayerSessionManager.closeRoom(roomId);

      activeTabClaimRef.current = null;
      multiplayerJoinStartedRef.current = null;
      clearMultiplayerJoinTimeout();
      isJoiningMultiplayerRef.current = false;
      setIsJoiningMultiplayer(false);
      setPendingJoin(null);
      setPendingMultiplayerClaimIds(null);
      setActiveRoom(null);
      setIsMultiplayerRoomModalOpen(false);
      setIsMultiplayerParticipantRoomModalOpen(false);
      setIsMultiplayerTransitioning(false);
      clearPendingRoomJoin();
      clearRoomUrlQuery();
      returnToDashboard();
      showToastRef.current({ message: tAppRef.current('app_toast_multiplayer_moved_to_new_tab'), type: 'info' });
    });
    return () => {
      unsubscribe();
    };
  }, [clearMultiplayerJoinTimeout, clearPendingRoomJoin, clearRoomUrlQuery, returnToDashboard, setActiveRoom, setPendingJoin]);

  useEffect(() => () => {
    clearMultiplayerJoinTimeout();
    roomOpeningRef.current?.abort();
    roomOpeningRef.current = null;
  }, [clearMultiplayerJoinTimeout]);

  useEffect(() => () => {
    for (const timeoutId of completionRelayTimeoutsRef.current.values()) window.clearTimeout(timeoutId);
    completionRelayTimeoutsRef.current.clear();
  }, []);

  useEffect(() => multiplayerSessionManager.subscribe(() => setMultiplayerVersion((version) => version + 1)), []);

  const notifyParticipantCompletion = useCallback((roomId: string) => {
    multiplayerSessionManager.setConnectionStatus(roomId, 'disconnected');
    showToastRef.current({ message: tAppRef.current('app_toast_multiplayer_room_ended'), type: 'info' });
  }, []);

  useEffect(() => {
    const scorePadWindow = window as ScorePadWindow;
    scorePadWindow.__boardGameScorePadMultiplayerActive = Boolean(
      activeMultiplayerRoom || pendingMultiplayerJoin || isJoiningMultiplayer || isMultiplayerTransitioning || isOpeningMultiplayerRoom
    );
    scorePadWindow.__boardGameScorePadMultiplayerJoinPending = Boolean(pendingMultiplayerJoin || isJoiningMultiplayer);
    window.dispatchEvent(new Event(MULTIPLAYER_STATE_CHANGE_EVENT));
  }, [activeMultiplayerRoom, isJoiningMultiplayer, isMultiplayerTransitioning, isOpeningMultiplayerRoom, pendingMultiplayerJoin]);

  useEffect(() => {
    if (!activeMultiplayerRoom || activeMultiplayerRoom.role !== 'player') return;
    const returned = multiplayerSessionManager.takeReturnedSession(activeMultiplayerRoom.roomId);
    if (!returned) return;
    releaseParticipantTabClaim(activeMultiplayerRoom.roomId);

    setIsMultiplayerTransitioning(true);
    setPendingMultiplayerClaimIds(null);
    setIsMultiplayerParticipantRoomModalOpen(false);
    void (async () => {
      try {
        const resumed = await appDataRef.current.resumeSessionById(returned.id);
        if (!resumed) throw new Error('returned_session_resume_failed');
        showToastRef.current({ message: tAppRef.current('app_toast_multiplayer_ownership_returned'), type: 'success' });
      } catch (error) {
        console.warn('[multiplayer] Failed to restore returned local session:', error);
      } finally {
        // Keep the room active until the local session has been restored. This
        // prevents a fast back/exit action from racing the ownership handoff.
        setActiveRoom(null);
        setIsMultiplayerTransitioning(false);
      }
    })();
  }, [activeMultiplayerRoom, multiplayerVersion, releaseParticipantTabClaim, setActiveRoom]);

  const applyRemoteBootstrapToPlayerRuntime = useCallback((
    roomId: string,
    bootstrapMessage: BootstrapPackageMessage,
  ) => applyMultiplayerParticipantBootstrap({
    roomId, bootstrapMessage,
    resumeSession: (sessionId, shouldActivate) => appDataRef.current.resumeSessionById(sessionId, shouldActivate),
  }), []);

  const ensurePlayerRuntime = useCallback((
    roomId: string,
    bootstrapMessage: BootstrapPackageMessage,
    transport: ReturnType<typeof createMultiplayerP2PRuntimeTransport>,
    isStillCurrent: () => boolean,
  ) => ensureMultiplayerParticipantRuntime({
    creations: playerRuntimeCreationsRef.current,
    roomId, bootstrapMessage, transport, isStillCurrent,
    onParticipantCompletion: notifyParticipantCompletion,
  }), [notifyParticipantCompletion]);

  useMultiplayerQrJoinLifecycle({
    isDbReady: appData.isDbReady,
    enterActiveSession,
    activeMultiplayerRoomRef,
    pendingMultiplayerJoinRef,
    multiplayerJoinStartedRef,
    multiplayerJoinTimeoutRef,
    isJoiningMultiplayerRef,
    participantTransportRef,
    tabCoordinatorRef,
    playerRuntimeCreationsRef,
    showToastRef,
    tAppRef,
    setActiveRoom,
    setPendingJoin,
    setPendingMultiplayerClaimIds,
    setIsMultiplayerParticipantRoomModalOpen,
    setIsMultiplayerTransitioning,
    setIsJoiningMultiplayer,
    clearMultiplayerJoinTimeout,
    clearPendingRoomJoin,
    clearRoomUrlQuery,
    rememberPendingRoomJoin,
    claimParticipantTab,
    releaseParticipantTabClaim,
    resetMultiplayerJoinState,
    applyRemoteBootstrapToPlayerRuntime,
    ensurePlayerRuntime,
  });

  const tryRestoreMultiplayerRoom = useCallback(async (sessionId: string, resumedOfficialTemplate?: GameTemplate): Promise<boolean> => {
    return restoreMultiplayerRoomForSession({
      sessionId, resumedOfficialTemplate,
      onInvitationRequired: () => showToastRef.current({ message: tAppRef.current('app_toast_multiplayer_rescan'), type: 'warning' }),
      claimParticipantTab,
      ownsParticipantClaim: (claim) => activeTabClaimRef.current?.generation === claim.generation,
      isCurrentParticipantClaim: (claim) => activeTabClaimRef.current?.generation === claim.generation
        && tabCoordinatorRef.current?.isCurrent(claim) === true,
      releaseParticipantTabClaim,
      onRoomRestored: setActiveRoom,
      applyRemoteBootstrap: applyRemoteBootstrapToPlayerRuntime,
      onParticipantCompletion: notifyParticipantCompletion,
    });
  }, [applyRemoteBootstrapToPlayerRuntime, claimParticipantTab, notifyParticipantCompletion, releaseParticipantTabClaim, setActiveRoom]);

  const handleOpenMultiplayerRoom = useCallback(() => {
    if (activeMultiplayerRoomRef.current?.role === 'player' || isMultiplayerTransitioning) return;
    const { currentSession, activeTemplate } = appDataRef.current;
    if (!currentSession || currentSession.status !== 'active' || !activeTemplate) return;

    roomModalSessionIdRef.current = currentSession.id;
    setHasMultiplayerRoomOpenError(false);
    setIsMultiplayerRoomModalOpen(true);
  }, [isMultiplayerTransitioning]);

  const handleCreateMultiplayerRoom = useCallback(async () => {
    const { currentSession, activeTemplate } = appDataRef.current;
    if (roomOpeningRef.current || activeMultiplayerRoomRef.current || pendingMultiplayerJoinRef.current
      || isJoiningMultiplayerRef.current || isMultiplayerTransitioning
      || !currentSession || currentSession.status !== 'active' || !activeTemplate
      || roomModalSessionIdRef.current !== currentSession.id) return;

    const request = new AbortController();
    roomOpeningRef.current = request;
    setIsOpeningMultiplayerRoom(true);
    setHasMultiplayerRoomOpenError(false);
    const isCurrentRequest = () => roomOpeningRef.current === request && !request.signal.aborted
      && roomModalSessionIdRef.current === currentSession.id
      && appDataRef.current.currentSession?.id === currentSession.id
      && appDataRef.current.currentSession.status === 'active'
      && !activeMultiplayerRoomRef.current && !pendingMultiplayerJoinRef.current;
    await openMultiplayerHostRoom({
      readBoard: () => appDataRef.current,
      signal: request.signal,
      isCurrentRequest,
      onOpened: (roomId) => setActiveRoom({ roomId, role: 'host' }),
      onOpenError: () => setHasMultiplayerRoomOpenError(true),
      onSettled: () => {
        if (roomOpeningRef.current === request) {
          roomOpeningRef.current = null;
          setIsOpeningMultiplayerRoom(false);
        }
      },
    });
  }, [isMultiplayerTransitioning, setActiveRoom]);

  const handleConfirmMultiplayerPlayers = useCallback(async (playerIds: string[]) => {
    const pendingJoin = pendingMultiplayerJoinRef.current;
    if (!pendingJoin) return;
    const { roomId, transport } = pendingJoin;
    const isCurrentPendingJoin = () => pendingMultiplayerJoinRef.current?.roomId === roomId && pendingMultiplayerJoinRef.current.transport === transport;

    try {
      await confirmMultiplayerParticipantJoin({
        pendingJoin, playerIds, isCurrent: isCurrentPendingJoin,
        onParticipantCompletion: notifyParticipantCompletion,
        onRoomSelected: (normalizedPlayerIds) => {
          setActiveRoom({ roomId, role: 'player', playerIds: normalizedPlayerIds });
          clearRoomUrlQuery();
        },
        resumeSession: (sessionId, shouldActivate) => appDataRef.current.resumeSessionById(sessionId, shouldActivate),
        onJoined: () => {
          setPendingJoin(null);
          clearPendingRoomJoin();
          enterActiveSession('qr-join');
        },
      });
    } catch (error) {
      if (!isCurrentPendingJoin()) return;
      console.warn('[multiplayer] Failed to finish player join:', error);
      await multiplayerSessionManager.closeRoom(roomId, { deleteLocalRoom: true });
      releaseParticipantTabClaim(roomId);
      resetMultiplayerJoinState(roomId);
      showToastRef.current({ message: tAppRef.current('app_toast_multiplayer_join_timeout'), type: 'warning' });
    }
  }, [clearPendingRoomJoin, clearRoomUrlQuery, enterActiveSession, notifyParticipantCompletion, releaseParticipantTabClaim, resetMultiplayerJoinState, setActiveRoom, setPendingJoin]);

  const handleRequestMultiplayerPlayerClaim = useCallback((_playerId: string) => {
    if (!activeMultiplayerRoom || activeMultiplayerRoom.role !== 'player') return;
    setPendingMultiplayerClaimIds([...(activeMultiplayerRoom.playerIds ?? [])]);
  }, [activeMultiplayerRoom]);

  const handleConfirmMultiplayerPlayerClaims = useCallback((playerIds: string[]) => {
    if (!activeMultiplayerRoom || activeMultiplayerRoom.role !== 'player') return;
    const managedRoom = multiplayerSessionManager.get(activeMultiplayerRoom.roomId);
    if (managedRoom?.runtime?.role !== 'player') return;

    const nextPlayerIds = [...new Set(playerIds)];
    if (!managedRoom.runtime.controller.setPlayerClaims(nextPlayerIds)) return;
    setActiveRoom({ ...activeMultiplayerRoom, playerIds: nextPlayerIds });
    setPendingMultiplayerClaimIds(null);
  }, [activeMultiplayerRoom, setActiveRoom]);

  const handleCancelMultiplayerPlayerClaims = useCallback(() => setPendingMultiplayerClaimIds(null), []);

  const handleCancelMultiplayerJoin = useCallback(() => {
    const pendingJoin = pendingMultiplayerJoinRef.current;
    if (pendingJoin?.roomId && multiplayerSessionManager.get(pendingJoin.roomId)?.runtime) {
      void multiplayerSessionManager.closeRoom(pendingJoin.roomId, { deleteLocalRoom: true });
    } else {
      pendingJoin?.transport.stop?.();
    }
    if (pendingJoin) resetMultiplayerJoinState(pendingJoin.roomId);
    if (pendingJoin) releaseParticipantTabClaim(pendingJoin.roomId);
    participantTransportRef.current = null;
  }, [releaseParticipantTabClaim, resetMultiplayerJoinState]);

  const prepareMultiplayerSessionExit = useCallback(() => {
    // Remove the QR join route before any persistence or transport work. This
    // makes an in-flight SW update or page reload land on the dashboard rather
    // than replaying the room join.
    handleCloseMultiplayerRoomModal();
    clearRoomUrlQuery();
    clearPendingRoomJoin();
    multiplayerJoinStartedRef.current = null;
    clearMultiplayerJoinTimeout();
    setIsMultiplayerTransitioning(true);
  }, [clearMultiplayerJoinTimeout, clearPendingRoomJoin, clearRoomUrlQuery, handleCloseMultiplayerRoomModal]);

  const finalizeMultiplayerSessionExit = useCallback(() => {
    const activeRoom = activeMultiplayerRoomRef.current;
    if (activeRoom?.role === 'host') {
      multiplayerSessionManager.detachView(activeRoom.roomId);
      // Keep the host runtime and local room record for explicit resume from
      // the active-session card, but do not keep the dashboard marked active.
      setActiveRoom(null);
      setIsMultiplayerRoomModalOpen(false);
    }

    setIsMultiplayerTransitioning(false);
  }, [setActiveRoom]);

  const multiplayerRoomState = activeMultiplayerRoom ? multiplayerSessionManager.get(activeMultiplayerRoom.roomId) : null;
  const routes = multiplayerRoomState?.routes;
  const multiplayerJoinUrl = activeMultiplayerRoom?.role === 'host' && multiplayerRoomState?.status === 'connected'
    && (!routes || routes.directReady || routes.relayReady)
    ? createMultiplayerJoinUrl(window.location.origin, window.location.pathname, activeMultiplayerRoom.roomId)
      + (multiplayerRoomState.runtime?.role === 'host' ? multiplayerRoomState.runtime.inviteFragment ?? '' : '')
    : '';

  const handlePublishMultiplayerBoardUpdate = useCallback(async () => {
    if (!activeMultiplayerRoom || activeMultiplayerRoom.role !== 'host') return;
    const managedRoom = multiplayerSessionManager.get(activeMultiplayerRoom.roomId);
    if (managedRoom?.runtime?.role !== 'host') return;
    await managedRoom.runtime.controller.publishBoard();
  }, [activeMultiplayerRoom]);

  const releaseHostMultiplayerRoom = useCallback(async () => {
    const activeRoom = activeMultiplayerRoomRef.current;
    if (!activeRoom || activeRoom.role !== 'host') return;
    const roomId = activeRoom.roomId;
    return completeMultiplayerHostRoom({
      roomId,
      onReleased: (retainedRelay) => {
        if (retainedRelay) {
          const timeoutId = window.setTimeout(() => {
            completionRelayTimeoutsRef.current.delete(roomId);
            void multiplayerSessionManager.closeRoom(roomId, { deleteLocalRoom: true });
          }, MULTIPLAYER_COMPLETION_RELAY_TTL_MS);
          completionRelayTimeoutsRef.current.set(roomId, timeoutId);
        }
        clearRoomUrlQuery();
        if (retainedRelay) clearPendingRoomJoin();
        setActiveRoom(null);
        setIsMultiplayerParticipantRoomModalOpen(false);
        setIsMultiplayerRoomModalOpen(false);
      },
    });
  }, [clearPendingRoomJoin, clearRoomUrlQuery, setActiveRoom]);

  const clearVisibleMultiplayerRoomState = useCallback(() => {
    multiplayerJoinStartedRef.current = null;
    clearMultiplayerJoinTimeout();
    isJoiningMultiplayerRef.current = false;
    setIsJoiningMultiplayer(false);
    clearRoomUrlQuery();
    clearPendingRoomJoin();
    setActiveRoom(null);
    setIsMultiplayerParticipantRoomModalOpen(false);
  }, [clearMultiplayerJoinTimeout, clearPendingRoomJoin, clearRoomUrlQuery, setActiveRoom]);

  const releaseParticipantMultiplayerRoom = useCallback(async () => {
    const activeRoom = activeMultiplayerRoomRef.current;
    if (!activeRoom || activeRoom.role !== 'player') return;
    const managedRoom = multiplayerSessionManager.get(activeRoom.roomId);
    const transport = participantTransportRef.current;
    participantTransportRef.current = null;
    releaseParticipantTabClaim(activeRoom.roomId);
    try {
      if (managedRoom?.runtime?.role === 'player') managedRoom.runtime.leaveRoom();
      else transport?.stop?.();
    } catch (err) {
      console.warn('[multiplayer] Failed to stop participant transport:', err);
    }
    // Preserve the visible projection, including local inputs awaiting ACK.
    // Ordinary autosave/exit now owns it; stopped receives cannot overwrite it.
    try {
      const localSession = managedRoom?.runtime?.session.session ?? managedRoom?.session;
      if (localSession) appDataRef.current.updateSession(localSession, {
        template: managedRoom?.runtime?.session.template,
      });
    } finally {
      clearVisibleMultiplayerRoomState();
      setPendingJoin(null);
      setPendingMultiplayerClaimIds(null);
      setIsMultiplayerTransitioning(false);
      await multiplayerSessionManager.closeRoom(activeRoom.roomId, {
        deleteLocalRoom: true,
        awaitLocalCleanup: false,
      });
    }
  }, [clearVisibleMultiplayerRoomState, releaseParticipantTabClaim, setPendingJoin]);

  const releaseMultiplayerRoomForSession = useCallback(async (sessionId: string) => {
    const room = await multiplayerLocalStore.getRoomBySessionId(sessionId);
    if (!room) return;

    const ownsVisibleRoom = activeMultiplayerRoomRef.current?.roomId === room.roomId;
    if (ownsVisibleRoom) dismissActiveModalsForViewChange(clearRoomUrlQuery);

    const managedRoom = multiplayerSessionManager.get(room.roomId);
    if (managedRoom?.runtime?.role === 'player') {
      managedRoom.runtime.leaveRoom();
    }
    await multiplayerSessionManager.closeRoom(room.roomId, { deleteLocalRoom: true });
    participantTransportRef.current = null;
    releaseParticipantTabClaim(room.roomId);
    if (activeMultiplayerRoomRef.current?.roomId !== room.roomId) return;

    clearVisibleMultiplayerRoomState();
    setIsMultiplayerRoomModalOpen(false);
  }, [clearRoomUrlQuery, clearVisibleMultiplayerRoomState, releaseParticipantTabClaim]);

  useEffect(() => subscribeToSessionDeletion((sessionId) => {
    const activeRoom = activeMultiplayerRoomRef.current;
    const activeSessionId = activeRoom ? multiplayerSessionManager.get(activeRoom.roomId)?.session?.id : null;
    void releaseMultiplayerRoomForSession(sessionId).then(() => {
      if (activeSessionId === sessionId) returnToDashboard();
    });
  }), [releaseMultiplayerRoomForSession, returnToDashboard]);

  useEffect(() => {
    const activeRoom = activeMultiplayerRoomRef.current;
    if (!appData.isDbReady || !activeRoom) return;

    const sessionId = multiplayerSessionManager.get(activeRoom.roomId)?.session?.id;
    if (!sessionId || appData.activeSessions?.some((session) => session.id === sessionId)) return;

    // The live query also observes IndexedDB changes made by another tab. Read
    // once more before teardown so a just-imported bootstrap is not mistaken
    // for a deletion while the live query is catching up.
    let cancelled = false;
    void db.sessions.get(sessionId).then((session) => {
      if (cancelled || session || activeMultiplayerRoomRef.current?.roomId !== activeRoom.roomId) return;
      return releaseMultiplayerRoomForSession(sessionId).then(() => returnToDashboard());
    });
    return () => { cancelled = true; };
  }, [appData.activeSessions, appData.isDbReady, releaseMultiplayerRoomForSession, returnToDashboard]);

  return {
    activeMultiplayerRoom,
    activeMultiplayerRoomState: multiplayerRoomState,
    isMultiplayerTransitioning,
    multiplayerJoinUrl,
    pendingMultiplayerJoin,
    pendingMultiplayerClaimIds,
    isJoiningMultiplayer,
    isMultiplayerRoomModalOpen,
    isOpeningMultiplayerRoom,
    hasMultiplayerRoomOpenError,
    handleCloseMultiplayerRoomModal,
    isMultiplayerParticipantRoomModalOpen,
    setIsMultiplayerParticipantRoomModalOpen,
    tryRestoreMultiplayerRoom,
    handleOpenMultiplayerRoom,
    handleCreateMultiplayerRoom,
    handleConfirmMultiplayerPlayers,
    handleRequestMultiplayerPlayerClaim,
    handleConfirmMultiplayerPlayerClaims,
    handleCancelMultiplayerPlayerClaims,
    handleCancelMultiplayerJoin,
    prepareMultiplayerSessionExit,
    finalizeMultiplayerSessionExit,
    handlePublishMultiplayerBoardUpdate,
    releaseHostMultiplayerRoom,
    releaseParticipantMultiplayerRoom,
    releaseMultiplayerRoomForSession,
  };
};
