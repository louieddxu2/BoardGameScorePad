import Peer from 'peerjs';
import type { GameSession, GameTemplate } from '../../types';
import { generateId } from '../../utils/idGenerator';
import { getOrCreateMultiplayerDeviceId, multiplayerDeliveryStore } from './multiplayerDeliveryStore';
import { createLocalScoreStateSyncAdapter, multiplayerLocalStore } from './multiplayerLocalStore';
import { createMultiplayerP2PRuntimeTransport } from './multiplayerP2PRuntimeTransport';
import { createMultiplayerHostRoomRuntime } from './multiplayerRoomRuntime';
import { multiplayerSessionManager } from './multiplayerSessionManager';
import { MULTIPLAYER_JOIN_DEADLINE_MS } from './multiplayerConnectionLifecycle';
import { createRelayAccess, type RelayAccess } from './relay/roomAccess';
import { releaseMultiplayerRoomOwnership, retainMultiplayerCompletionRelay } from './multiplayerPersistence';

/** Show the invitation only when at least one route has registered. */
export const createMultiplayerHostTransport = (roomId: string, relay: RelayAccess, onReady?: () => void) =>
  createMultiplayerP2PRuntimeTransport({
    Peer, relay,
    adapter: createLocalScoreStateSyncAdapter(roomId, 'host'),
    logger: message => console.info('[multiplayer]', message),
    onHostReadyChange: ready => {
      multiplayerSessionManager.setConnectionStatus(roomId, ready ? 'connected' : 'reconnecting');
      if (ready) onReady?.();
    },
  });

/** Bootstrap and start a host room while honoring the caller's cancellation token. */
export const openMultiplayerHostRoom = async ({
  readBoard, signal, isCurrentRequest, onOpened, onOpenError, onSettled, onHostSuperseded,
}: {
  readBoard: () => { currentSession: GameSession | null; activeTemplate: GameTemplate | null };
  signal: AbortSignal;
  isCurrentRequest: () => boolean;
  onOpened: (roomId: string) => void;
  onHostSuperseded?: (roomId: string) => void;
  onOpenError: () => void;
  onSettled: () => void;
}): Promise<void> => {
  let roomId: string | undefined;
  let transport: ReturnType<typeof createMultiplayerP2PRuntimeTransport> | undefined;
  let registered = false;
  let opened = false;
  let settleRegistration: ((ready: boolean) => void) | undefined;
  let timeout: number | undefined;
  const cancelRegistration = () => settleRegistration?.(false);
  try {
    const [deviceId, relay] = await Promise.all([
      getOrCreateMultiplayerDeviceId(multiplayerDeliveryStore), createRelayAccess(),
    ]);
    const { currentSession: roomSession, activeTemplate: roomTemplate } = readBoard();
    if (!isCurrentRequest() || !roomSession || !roomTemplate) return;

    roomId = `scorepad-${generateId(24)}`;
    const createdRoomId = roomId;
    transport = createMultiplayerHostTransport(roomId, relay, () => settleRegistration?.(true));
    const callbacks = multiplayerSessionManager.createRuntimeCallbacks(roomId);
    const runtime = await createMultiplayerHostRoomRuntime({
      roomId,
      hostDeviceId: deviceId,
      onHostSuperseded: () => {
        cancelRegistration();
        onHostSuperseded?.(createdRoomId);
      },
      template: roomTemplate,
      session: roomSession,
      store: multiplayerLocalStore,
      deliveryStore: multiplayerDeliveryStore,
      transport,
      onSessionSnapshot: callbacks.onSessionSnapshot,
      onBoardSyncStatus: callbacks.onBoardSyncStatus,
      onParticipantClaims: (claims) => multiplayerSessionManager.setParticipantClaims(createdRoomId, claims),
    });
    // Closing or leaving during bootstrap must not start a late room.
    if (!isCurrentRequest()) { runtime.stop(); return; }
    multiplayerSessionManager.register(roomId, runtime, 'connecting');
    registered = true;
    transport.setConnectionChangeHandler?.((connectionCount) => multiplayerSessionManager.setConnectionCount(createdRoomId, connectionCount));
    const registration = new Promise<boolean>(resolve => { settleRegistration = resolve; });
    signal.addEventListener('abort', cancelRegistration);
    timeout = window.setTimeout(cancelRegistration, MULTIPLAYER_JOIN_DEADLINE_MS);
    runtime.start();
    const ready = await registration;
    if (!isCurrentRequest()) return;
    if (!ready) {
      onOpenError();
      return;
    }
    onOpened(roomId);
    opened = true;
  } catch (error) {
    console.warn('[multiplayer] Failed to open room:', error);
    if (isCurrentRequest()) onOpenError();
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener('abort', cancelRegistration);
    settleRegistration = undefined;
    if (!opened && roomId) {
      try {
        if (!registered) transport?.stop?.();
        await multiplayerSessionManager.closeRoom(roomId, { deleteLocalRoom: true });
      } catch (error) {
        console.warn('[multiplayer] Failed to clean up unopened room:', error);
      }
    }
    onSettled();
  }
};

/** Persist completion before letting the caller clear UI or schedule relay cleanup. */
export const completeMultiplayerHostRoom = async ({
  roomId, onReleased,
}: {
  roomId: string;
  onReleased: (retainedRelay: boolean) => void;
}): Promise<GameSession | undefined> => {
  const managedRoom = multiplayerSessionManager.get(roomId);
  if (!managedRoom?.runtime || managedRoom.runtime.role !== 'host') return;
  const completed = await managedRoom.runtime.controller.complete();
  if (await managedRoom.runtime.hostStore?.ownsHostRoom?.() === false) return;
  const roomRecord = await multiplayerLocalStore.getRoom(roomId);
  if (!roomRecord) {
    const localSession = await releaseMultiplayerRoomOwnership({
      store: multiplayerLocalStore,
      roomId,
      session: completed.finalSession,
      completedAt: completed.completedAt,
    });
    await multiplayerSessionManager.closeRoom(roomId, { deleteLocalRoom: true });
    onReleased(false);
    return localSession ?? undefined;
  }

  const relay = await retainMultiplayerCompletionRelay({
    store: managedRoom.runtime.hostStore ?? multiplayerLocalStore,
    room: roomRecord,
    template: completed.template,
    session: completed.finalSession,
    revision: completed.revision,
    completedAt: completed.completedAt,
  });
  if (!relay) {
    await multiplayerSessionManager.closeRoom(roomId, { deleteLocalRoom: true });
    onReleased(false);
    return;
  }
  onReleased(true);
  return completed.finalSession;
};
