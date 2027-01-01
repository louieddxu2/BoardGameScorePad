import Peer from 'peerjs';
import { createRelayAccess, hasInvitation } from './relay/roomAccess';
import type { GameTemplate } from '../../types';
import { getOrCreateMultiplayerDeviceId, multiplayerDeliveryStore } from './multiplayerDeliveryStore';
import { createLocalScoreStateSyncAdapter, multiplayerLocalStore } from './multiplayerLocalStore';
import { multiplayerParticipantBindingStore, participantBindingKey } from './multiplayerParticipantBinding';
import { createMultiplayerP2PRuntimeTransport } from './multiplayerP2PRuntimeTransport';
import { createMultiplayerHostTransport } from './multiplayerHostRoomLifecycle';
import { restoreMultiplayerHostRoomRuntime, restoreMultiplayerPlayerRoomRuntime } from './multiplayerRoomRuntime';
import type { MultiplayerPlayerRoomRuntime } from './multiplayerRoomRuntime';
import { multiplayerSessionManager } from './multiplayerSessionManager';
import type { MultiplayerTabClaim } from './multiplayerTabCoordinator';
import type { BootstrapPackageMessage } from './protocol';

type RestoredRoom = { roomId: string; role: 'host' | 'player'; playerIds?: string[] };

/** Restores a persisted room while preserving the participant tab claim across awaits. */
export const restoreMultiplayerRoomForSession = async (options: {
  sessionId: string;
  resumedOfficialTemplate?: GameTemplate;
  claimParticipantTab: (roomId: string) => MultiplayerTabClaim;
  ownsParticipantClaim: (claim: MultiplayerTabClaim) => boolean;
  isCurrentParticipantClaim: (claim: MultiplayerTabClaim) => boolean;
  releaseParticipantTabClaim: (roomId: string) => void;
  onRoomRestored: (room: RestoredRoom) => void;
  applyRemoteBootstrap: (roomId: string, message: BootstrapPackageMessage) => Promise<boolean>;
  onParticipantCompletion: (roomId: string, hadPending: boolean) => void;
  onInvitationRequired: () => void;
  onHostSuperseded: (roomId: string) => void;
  /** The sheet stays closed: editing it without its room could overwrite players' scores. */
  onRestoreFailed: () => void;
}): Promise<boolean> => {
  let participantClaim: MultiplayerTabClaim | null = null;
  const isCurrentParticipantRestore = () => !participantClaim || options.isCurrentParticipantClaim(participantClaim);
  const rejectSupersededRestore = (runtime?: MultiplayerPlayerRoomRuntime | null) => {
    runtime?.stop();
    return false;
  };

  try {
    const room = await multiplayerLocalStore.getRoomBySessionId(options.sessionId);
    if (!room) return true;

    // A completed host relay remains available to reconnecting participants,
    // but no longer represents a room that can be restored into the UI.
    if (room.status === 'completed') return true;

    if (room.role === 'player') {
      participantClaim = options.claimParticipantTab(room.roomId);
      if (!isCurrentParticipantRestore()) return false;
    }

    let existingManagedRoom = multiplayerSessionManager.get(room.roomId);
    const existing = existingManagedRoom?.runtime;
    if (existing?.role === 'host' && await existing.hostStore?.ownsHostRoom?.() === false) {
      await multiplayerSessionManager.closeRoom(room.roomId);
      existingManagedRoom = null;
    }
    if (existingManagedRoom?.runtime) {
      if (room.role === 'host') {
        options.onRoomRestored({ roomId: room.roomId, role: 'host' });
      } else {
        const deviceId = await getOrCreateMultiplayerDeviceId(multiplayerDeliveryStore);
        if (!isCurrentParticipantRestore()) return false;
        const binding = await multiplayerParticipantBindingStore.get(participantBindingKey(room.roomId, deviceId));
        if (!isCurrentParticipantRestore()) return false;
        const playerIds = binding?.playerIds ?? (binding?.playerId ? [binding.playerId] : []);
        options.onRoomRestored({ roomId: room.roomId, role: 'player', playerIds });
      }
      return true;
    }

    if (room.role === 'host') {
      // Upgrade a room saved by a version which only knew the public Peer ID.
      // Restoring the host persists this invitation with the same session.
      const access = hasInvitation(room.localRelay) && room.localRelay.owner ? room.localRelay : await createRelayAccess();
      const transport = createMultiplayerHostTransport(room.roomId, access);
      const callbacks = multiplayerSessionManager.createRuntimeCallbacks(room.roomId);
      const runtime = await restoreMultiplayerHostRoomRuntime({
        roomId: room.roomId,
        resumedOfficialTemplate: options.resumedOfficialTemplate,
        store: multiplayerLocalStore,
        deliveryStore: multiplayerDeliveryStore,
        transport,
        onSessionSnapshot: callbacks.onSessionSnapshot,
        onBoardSyncStatus: callbacks.onBoardSyncStatus,
        onHostSuperseded: () => options.onHostSuperseded(room.roomId),
        onParticipantClaims: (claims) => multiplayerSessionManager.setParticipantClaims(room.roomId, claims),
      });
      if (!runtime) {
        transport.stop?.();
        options.onRestoreFailed();
        return false;
      }
      multiplayerSessionManager.register(room.roomId, runtime, 'connecting');
      transport.setConnectionChangeHandler?.((connectionCount) => multiplayerSessionManager.setConnectionCount(room.roomId, connectionCount));
      runtime.start();
      options.onRoomRestored({ roomId: room.roomId, role: 'host' });
      return true;
    }

    if (!hasInvitation(room.localRelay)) {
      options.releaseParticipantTabClaim(room.roomId);
      options.onInvitationRequired();
      return false;
    }
    const deviceId = await getOrCreateMultiplayerDeviceId(multiplayerDeliveryStore);
    if (!isCurrentParticipantRestore()) return false;
    const binding = await multiplayerParticipantBindingStore.get(participantBindingKey(room.roomId, deviceId));
    if (!isCurrentParticipantRestore()) return false;
    const playerIds = binding?.playerIds ?? (binding?.playerId ? [binding.playerId] : []);
    const adapter = createLocalScoreStateSyncAdapter(room.roomId, 'player', {
      applyRemoteBootstrap: (message) => !isCurrentParticipantRestore() || options.applyRemoteBootstrap(room.roomId, message),
      onRemoteCompletion: async (message) => {
        const managedRoom = multiplayerSessionManager.get(room.roomId);
        if (managedRoom?.runtime?.role === 'player') await managedRoom.runtime.receive(message);
      },
    });
    const transport = createMultiplayerP2PRuntimeTransport({ Peer, adapter, relay: room.localRelay, logger: (message) => console.info('[multiplayer]', message) });
    const callbacks = multiplayerSessionManager.createRuntimeCallbacks(room.roomId);
    const runtime = await restoreMultiplayerPlayerRoomRuntime({
      roomId: room.roomId,
      resumedOfficialTemplate: options.resumedOfficialTemplate,
      deviceId,
      store: multiplayerLocalStore,
      bindingStore: multiplayerParticipantBindingStore,
      deliveryStore: multiplayerDeliveryStore,
      transport,
      onSessionSnapshot: callbacks.onSessionSnapshot,
      onOwnershipReturned: callbacks.onOwnershipReturned,
      onCompletionReceived: hadPending => options.onParticipantCompletion(room.roomId, hadPending),
    });
    if (!isCurrentParticipantRestore()) return rejectSupersededRestore(runtime);
    if (runtime) {
      multiplayerSessionManager.register(room.roomId, runtime, 'connecting');
      transport.setConnectionChangeHandler?.((connectionCount) => multiplayerSessionManager.setConnectionCount(room.roomId, connectionCount));
      runtime.start();
      await runtime.restoreParticipantBinding();
      if (!isCurrentParticipantRestore()) return rejectSupersededRestore(runtime);
      options.onRoomRestored({ roomId: room.roomId, role: 'player', playerIds });
      return true;
    }
    options.releaseParticipantTabClaim(room.roomId);
    return false;
  } catch (error) {
    console.warn('[multiplayer] Failed to restore multiplayer room:', error);
    if (isCurrentParticipantRestore()) options.onRestoreFailed();
    if (participantClaim && options.ownsParticipantClaim(participantClaim)) {
      options.releaseParticipantTabClaim(participantClaim.roomId);
    }
    return false;
  }
};
