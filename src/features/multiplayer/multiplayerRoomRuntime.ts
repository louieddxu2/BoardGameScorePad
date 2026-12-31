import { GameSession, GameTemplate, MultiplayerRoomRecord } from '../../types';
import { isOfficialTemplateId, localOfficialVersion } from '../official-boards/officialBoards';
import { MultiplayerDeliveryStore } from './multiplayerDeliveryStore';
import { MultiplayerParticipantBindingStore, participantBindingKey, saveParticipantBinding } from './multiplayerParticipantBinding';
import { MultiplayerBootstrapStore, MultiplayerCompletionReleaseStore, MultiplayerSnapshotStore, createMultiplayerRoomRecord, persistMultiplayerBootstrap, persistMultiplayerBootstrapRecords, releaseMultiplayerRoomOwnership } from './multiplayerPersistence';
import { BoardSyncStatus, MultiplayerRoomTransport, ParticipantClaimCounts, createMultiplayerPlayerRoomController, createMultiplayerRoomController } from './multiplayerRoomController';
import { createMultiplayerHostSession, createMultiplayerPlayerSessionFromBootstrap } from './multiplayerSession';
import { BootstrapPackageMessage, MULTIPLAYER_PROTOCOL_VERSION } from './protocol';
import { resolveBootstrapImport } from './sessionBootstrap';
import { relayFragment, type RelayAccess, type RoomRoutes } from './relay/roomAccess';

/**
 * Runtime composition for a multiplayer room. It deliberately has no PeerJS,
 * QR, or UI dependency: callers provide the established handshake transport.
 */
export interface MultiplayerRoomRuntimeTransport extends MultiplayerRoomTransport {
  localRelay?: RelayAccess;
  getRoutes?(): RoomRoutes;
  startHost?(roomId: string): unknown;
  joinRoom?(roomId: string): unknown;
  stop?(): void;
  setMessageReceiver?(receiver: (message: unknown, connection?: unknown) => void | Promise<void>): void;
  setConnectionOpenHandler?(handler: () => void | Promise<void>): void;
  setConnectionChangeHandler?(handler: (connectionCount: number) => void | Promise<void>): void;
  setConnectionCloseHandler?(handler: (connection: unknown) => void | Promise<void>): void;
  getConnectionCount?(): number;
}

export type MultiplayerRoomRuntimeStore = MultiplayerBootstrapStore & MultiplayerSnapshotStore;
export type MultiplayerPlayerRoomStore = MultiplayerRoomRuntimeStore & Pick<MultiplayerCompletionReleaseStore, 'deleteRoom'>;
export type MultiplayerRoomRecoveryStore = MultiplayerRoomRuntimeStore & {
  getRoom(roomId: string): Promise<MultiplayerRoomRecord | undefined>;
  getSession(sessionId: string): Promise<GameSession | undefined>;
};

const loadRoomSession = async (
  store: MultiplayerRoomRecoveryStore, room: MultiplayerRoomRecord, resumedOfficialTemplate?: GameTemplate,
) => {
  const [session, roomTemplate] = await Promise.all([
    store.getSession(room.sessionId),
    resumedOfficialTemplate ?? store.getTemplate(room.templateId),
  ]);
  if (!session || session.status !== 'active') return null;
  // A concurrent board edit must not pair the resumed board with a different session.
  const template = resumedOfficialTemplate ?? (session.templateId === room.templateId
    ? roomTemplate
    : await store.getTemplate(session.templateId));
  if (!template || (resumedOfficialTemplate && template.id !== session.templateId)) return null;
  if (isOfficialTemplateId(session.templateId) && session.officialVersion !== undefined
    && localOfficialVersion(template) !== session.officialVersion) return null;
  return { session, template };
};

// Keep access material on the local room row through board replacements. Never
// put it in the controller's room, session, templates or the exchange protocol.
const bootstrapStore = (store: MultiplayerBootstrapStore, access?: RelayAccess): MultiplayerBootstrapStore =>
  access ? {
    ...store,
    persistBootstrap: records => store.persistBootstrap({
      ...records, room: { ...records.room, localRelay: access },
    }),
  } : store;

export interface MultiplayerHostRoomRuntime {
  getRoutes?(): RoomRoutes;
  inviteFragment?: string;
  role: 'host';
  session: ReturnType<typeof createMultiplayerHostSession>;
  controller: ReturnType<typeof createMultiplayerRoomController>;
  start(): void;
  stop(): void;
  whenIdle?(): Promise<void>;
  receive(message: unknown, connection: unknown): Promise<boolean>;
  getConnectionCount(): number;
  getParticipantClaims(): ParticipantClaimCounts;
}

export interface MultiplayerPlayerRoomRuntime {
  getRoutes?(): RoomRoutes;
  role: 'player';
  session: ReturnType<typeof createMultiplayerPlayerSessionFromBootstrap>;
  controller: ReturnType<typeof createMultiplayerPlayerRoomController>;
  start(): void;
  stop(): void;
  whenIdle?(): Promise<void>;
  leaveRoom(): boolean;
  /** Reclaims the previously selected player; pending edits replay only after acceptance. */
  restoreParticipantBinding(): Promise<boolean>;
  receive(message: unknown): Promise<boolean>;
  getConnectionCount(): number;
  getParticipantClaims(): ParticipantClaimCounts;
}

export const createMultiplayerHostRoomRuntime = async (options: {
  roomId: string;
  hostDeviceId: string;
  template: GameTemplate;
  session: GameSession;
  revision?: number;
  createdAt?: number;
  requireExistingSession?: boolean;
  store: MultiplayerRoomRuntimeStore;
  deliveryStore: MultiplayerDeliveryStore;
  transport: MultiplayerRoomRuntimeTransport;
  onSessionSnapshot?: (session: GameSession) => void | Promise<void>;
  onParticipantClaims?: (claims: ParticipantClaimCounts) => void | Promise<void>;
  onBoardSyncStatus?: (status: BoardSyncStatus) => void;
  now?: () => number;
}): Promise<MultiplayerHostRoomRuntime> => {
  const now = options.now ?? Date.now;
  const hostSession = createMultiplayerHostSession(options);
  const hasStoredOfficialBoard = isOfficialTemplateId(hostSession.template.id)
    && (options.requireExistingSession || options.session.officialVersion !== undefined);
  const persisted = await persistMultiplayerBootstrapRecords(bootstrapStore(options.store, options.transport.localRelay), {
    template: hasStoredOfficialBoard ? undefined : hostSession.template,
    session: hostSession.session,
    room: createMultiplayerRoomRecord({
      room: hostSession.room,
      session: hostSession.session,
      revision: hostSession.revision,
      role: 'host',
      updatedAt: now(),
    }),
    ...(options.requireExistingSession ? { requireExistingSession: true } : {}),
  });
  if (!persisted) throw new Error('room_session_missing');
  const controller = createMultiplayerRoomController({
    role: 'host', hostSession, deliveryStore: options.deliveryStore,
    snapshotStore: options.store, transport: options.transport, now,
    onSnapshot: async (snapshot) => { await options.onSessionSnapshot?.(snapshot.session); },
    onParticipantClaims: options.onParticipantClaims,
    onBoardSyncStatus: options.onBoardSyncStatus,
  });
  options.transport.setMessageReceiver?.(async (message, connection) => { await controller.receive(message, connection); });
  options.transport.setConnectionCloseHandler?.(async (connection) => { await controller.releaseConnection(connection); });
  return {
    role: 'host', session: hostSession, controller,
    getRoutes: options.transport.getRoutes,
    inviteFragment: relayFragment(options.transport.localRelay),
    start: () => { options.transport.startHost?.(hostSession.room.roomId); },
    stop: () => { controller.stop(); options.transport.stop?.(); },
    receive: (message, connection) => controller.receive(message, connection),
    whenIdle: controller.whenIdle,
    getConnectionCount: () => options.transport.getConnectionCount?.() ?? 0,
    getParticipantClaims: () => controller.getParticipantClaims(),
  };
};

/** Rehydrates an existing host room without changing its room identity or revision. */
export const restoreMultiplayerHostRoomRuntime = async (options: {
  roomId: string;
  resumedOfficialTemplate?: GameTemplate;
  store: MultiplayerRoomRecoveryStore;
  deliveryStore: MultiplayerDeliveryStore;
  transport: MultiplayerRoomRuntimeTransport;
  onSessionSnapshot?: (session: GameSession) => void | Promise<void>;
  onParticipantClaims?: (claims: ParticipantClaimCounts) => void | Promise<void>;
  onBoardSyncStatus?: (status: BoardSyncStatus) => void;
  now?: () => number;
}): Promise<MultiplayerHostRoomRuntime | null> => {
  const room = await options.store.getRoom(options.roomId);
  if (!room || room.role !== 'host' || room.status === 'completed') return null;
  const restored = await loadRoomSession(options.store, room, options.resumedOfficialTemplate);
  if (!restored) return null;
  const { session, template } = restored;
  return createMultiplayerHostRoomRuntime({
    roomId: room.roomId,
    hostDeviceId: room.hostDeviceId,
    template,
    session,
    revision: room.revision,
    createdAt: room.createdAt,
    requireExistingSession: true,
    store: options.store,
    deliveryStore: options.deliveryStore,
    transport: options.transport,
    onSessionSnapshot: options.onSessionSnapshot,
    onParticipantClaims: options.onParticipantClaims,
    onBoardSyncStatus: options.onBoardSyncStatus,
    now: options.now,
  });
};

export const createMultiplayerPlayerRoomRuntime = async (options: {
  bootstrapMessage: BootstrapPackageMessage;
  requireExistingSession?: boolean;
  resolvedLocalTemplate?: GameTemplate;
  shouldPersist?: () => boolean;
  deviceId: string;
  store: MultiplayerPlayerRoomStore;
  bindingStore: MultiplayerParticipantBindingStore;
  deliveryStore: MultiplayerDeliveryStore;
  transport: MultiplayerRoomRuntimeTransport;
  onOwnershipReturned?: (session: GameSession) => void | Promise<void>;
  onCompletionReceived?: () => void | Promise<void>;
  onSessionSnapshot?: (session: GameSession) => void | Promise<void>;
  onClaimsAccepted?: (playerIds: string[]) => void | Promise<void>;
  now?: () => number;
}): Promise<MultiplayerPlayerRoomRuntime> => {
  const now = options.now ?? Date.now;
  const localStore = bootstrapStore(options.store, options.transport.localRelay);
  const resolvedBootstrap = await persistMultiplayerBootstrap(options.bootstrapMessage, localStore, 'player',
    options.shouldPersist, options.requireExistingSession, options.resolvedLocalTemplate);
  if (!resolvedBootstrap) throw new Error('room_stopped');
  const playerSession = createMultiplayerPlayerSessionFromBootstrap({
    bootstrapMessage: options.bootstrapMessage,
    resolvedBootstrap,
    now,
  });

  let pendingReplayClaims = new Set<string>();
  const pendingRuntimeTasks = new Set<Promise<unknown>>();
  let stopped = false;
  // A host completion stops the transport but may still return local ownership.
  // Explicit stop/leave also cancels that in-flight handoff.
  let abandoned = false;
  const stopRuntime = () => {
    if (stopped) return;
    stopped = true;
    pendingReplayClaims = new Set();
    options.transport.stop?.();
  };
  const controller = createMultiplayerPlayerRoomController({
    playerSession,
    isActive: () => !stopped,
    deviceId: options.deviceId,
    deliveryStore: options.deliveryStore,
    snapshotStore: options.store,
    bootstrapStore: localStore,
    transport: options.transport,
    now,
    onClaimAccepted: async (playerId) => {
      if (stopped) return;
      const existing = await options.bindingStore.get(participantBindingKey(playerSession.room.roomId, options.deviceId));
      if (stopped) return;
      const playerIds = new Set(existing?.playerIds ?? (existing?.playerId ? [existing.playerId] : []));
      playerIds.add(playerId);
      await saveParticipantBinding({
        store: options.bindingStore,
        roomId: playerSession.room.roomId,
        sessionId: playerSession.session.id,
        deviceId: options.deviceId,
        playerIds: [...playerIds],
        now,
      });
      pendingReplayClaims.delete(playerId);
      if (!stopped && pendingReplayClaims.size === 0) {
        await controller.replayPendingPatches();
      }
    },
    onClaimsAccepted: async (playerIds) => {
      if (stopped) return;
      const normalizedPlayerIds = [...new Set(playerIds)];
      const bindingId = participantBindingKey(playerSession.room.roomId, options.deviceId);
      if (normalizedPlayerIds.length > 0) {
        await saveParticipantBinding({
          store: options.bindingStore,
          roomId: playerSession.room.roomId,
          sessionId: playerSession.session.id,
          deviceId: options.deviceId,
          playerIds: normalizedPlayerIds,
          now,
        });
      } else {
        await options.bindingStore.delete(bindingId);
      }
      if (stopped) return;
      pendingReplayClaims.clear();
      await controller.replayPendingPatches();
      await options.onClaimsAccepted?.(normalizedPlayerIds);
    },
    onCompleted: async (message) => {
      if (stopped) return;
      // Completion is a terminal transport event. Disconnect before touching
      // IndexedDB so a slow or blocked local write cannot leave the UI looking
      // connected to a room that the host has already closed.
      stopRuntime();
      await options.onCompletionReceived?.();
      if (abandoned) return;
      await controller.waitForPendingWrites();
      if (abandoned) return;
      const localTemplate = await options.store.getTemplate(message.template.id);
      if (abandoned) return;
      const resolved = resolveBootstrapImport({
        version: MULTIPLAYER_PROTOCOL_VERSION,
        room: playerSession.room,
        template: message.template,
        session: message.finalSession,
        revision: message.revision,
        exportedAt: message.completedAt,
      }, localTemplate, playerSession);
      const localSession = await releaseMultiplayerRoomOwnership({
        store: options.store,
        roomId: playerSession.room.roomId,
        session: resolved.session,
        template: resolved.templateForSession,
        completedAt: message.completedAt,
        shouldPersist: () => !abandoned,
      });
      if (!localSession || abandoned) return;
      const pending = await options.deliveryStore.listOutbox(playerSession.room.roomId, playerSession.session.id);
      if (abandoned) return;
      await Promise.all(pending.map((record) => options.deliveryStore.deleteOutbox(record.id)));
      await options.bindingStore.delete(participantBindingKey(playerSession.room.roomId, options.deviceId));
      if (!abandoned) await options.onOwnershipReturned?.(localSession);
    },
    onSnapshot: async (snapshot) => { await options.onSessionSnapshot?.(snapshot.session); },
    onLocalSession: (session) => { void options.onSessionSnapshot?.(session); },
  });
  // Recover local optimistic inputs before the runtime is registered or reconnects.
  // Recovery does not send anything until claims have been accepted.
  await controller.restorePendingPatches();
  const restoreParticipantBinding = async () => {
    if (stopped) return false;
    const binding = await options.bindingStore.get(participantBindingKey(playerSession.room.roomId, options.deviceId));
    if (stopped) return false;
    const playerIds = binding?.playerIds ?? (binding?.playerId ? [binding.playerId] : []);
    if (!binding || binding.sessionId !== playerSession.session.id || !playerIds.length) return false;
    pendingReplayClaims = new Set(playerIds);
    for (const playerId of playerIds) {
      if (stopped) return false;
      controller.claimPlayer(playerId);
    }
    return true;
  };
  const receive = (message: unknown): Promise<boolean> => {
    if (stopped) return Promise.resolve(false);
    const task = controller.receive(message);
    pendingRuntimeTasks.add(task);
    void task.then(
      () => { pendingRuntimeTasks.delete(task); },
      () => { pendingRuntimeTasks.delete(task); },
    );
    return task;
  };
  const whenIdle = async () => {
    while (pendingRuntimeTasks.size > 0) {
      await Promise.all([...pendingRuntimeTasks]);
    }
    await controller.waitForPendingWrites();
    await controller.waitForReceivedWrites();
  };

  options.transport.setMessageReceiver?.(async (message) => {
    await receive(message);
  });
  options.transport.setConnectionOpenHandler?.(async () => { await restoreParticipantBinding(); });

  return {
    role: 'player', session: playerSession, controller,
    getRoutes: options.transport.getRoutes,
    start: () => { if (!stopped) options.transport.joinRoom?.(playerSession.room.roomId); },
    stop: () => { abandoned = true; stopRuntime(); },
    leaveRoom: () => {
      abandoned = true;
      if (stopped) return false;
      let sent = false;
      try {
        sent = controller.leaveRoom();
      } finally {
        stopRuntime();
      }
      return sent;
    },
    restoreParticipantBinding,
    receive,
    whenIdle,
    getConnectionCount: () => options.transport.getConnectionCount?.() ?? 0,
    getParticipantClaims: () => ({}),
  };
};

/** Rehydrates an existing player room runtime from stored room, session, and template. */
export const restoreMultiplayerPlayerRoomRuntime = async (options: {
  roomId: string;
  resumedOfficialTemplate?: GameTemplate;
  deviceId: string;
  store: MultiplayerRoomRecoveryStore & MultiplayerPlayerRoomStore;
  bindingStore: MultiplayerParticipantBindingStore;
  deliveryStore: MultiplayerDeliveryStore;
  transport: MultiplayerRoomRuntimeTransport;
  onOwnershipReturned?: (session: GameSession) => void | Promise<void>;
  onCompletionReceived?: () => void | Promise<void>;
  onSessionSnapshot?: (session: GameSession) => void | Promise<void>;
  onClaimsAccepted?: (playerIds: string[]) => void | Promise<void>;
  now?: () => number;
}): Promise<MultiplayerPlayerRoomRuntime | null> => {
  const room = await options.store.getRoom(options.roomId);
  if (!room || room.role !== 'player') return null;
  const restored = await loadRoomSession(options.store, room, options.resumedOfficialTemplate);
  if (!restored) return null;
  const { session, template } = restored;

  const bootstrapMessage: BootstrapPackageMessage = {
    type: 'room:bootstrap',
    roomId: room.roomId,
    package: {
      version: MULTIPLAYER_PROTOCOL_VERSION,
      room: {
        roomId: room.roomId,
        hostDeviceId: room.hostDeviceId,
        createdAt: room.createdAt,
      },
      template,
      session,
      revision: room.revision,
      exportedAt: room.updatedAt,
    },
  };

  return createMultiplayerPlayerRoomRuntime({
    bootstrapMessage,
    requireExistingSession: true,
    resolvedLocalTemplate: isOfficialTemplateId(template.id) ? template : undefined,
    deviceId: options.deviceId,
    store: options.store,
    bindingStore: options.bindingStore,
    deliveryStore: options.deliveryStore,
    transport: options.transport,
    onOwnershipReturned: options.onOwnershipReturned,
    onCompletionReceived: options.onCompletionReceived,
    onSessionSnapshot: options.onSessionSnapshot,
    onClaimsAccepted: options.onClaimsAccepted,
    now: options.now,
  });
};
