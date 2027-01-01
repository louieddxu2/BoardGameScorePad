import { GameSession } from '../../types';
import { MultiplayerHostRoomRuntime, MultiplayerPlayerRoomRuntime } from './multiplayerRoomRuntime';
import { BoardSyncStatus, ParticipantClaimCounts } from './multiplayerRoomController';
import { multiplayerLocalStore } from './multiplayerLocalStore';

export type MultiplayerConnectionStatus =
  | 'connecting'
  | 'reconnecting'
  | 'syncing' // Initial payload synchronization phase after P2P connection established
  | 'connected'
  | 'disconnected'
  | 'ownership-returned';

export type ManagedMultiplayerRuntime = MultiplayerHostRoomRuntime | MultiplayerPlayerRoomRuntime;

export interface MultiplayerRoomState {
  routes?: import('./relay/roomAccess').RoomRoutes;
  roomId: string;
  role: 'host' | 'player';
  status: MultiplayerConnectionStatus;
  isViewAttached: boolean;
  runtime: ManagedMultiplayerRuntime | null;
  session?: GameSession;
  returnedSession?: GameSession;
  connectionCount: number;
  participantClaims: ParticipantClaimCounts;
  hasUnpublishedBoardUpdate: boolean;
  boardSyncStatus: BoardSyncStatus;
}

export interface MultiplayerSessionManager {
  register(roomId: string, runtime: ManagedMultiplayerRuntime, status?: MultiplayerConnectionStatus): MultiplayerRoomState;
  get(roomId: string): MultiplayerRoomState | null;
  attachView(roomId: string): MultiplayerRoomState | null;
  detachView(roomId: string): void;
  setConnectionStatus(roomId: string, status: Exclude<MultiplayerConnectionStatus, 'ownership-returned'>): void;
  setConnectionCount(roomId: string, connectionCount: number): void;
  setParticipantClaims(roomId: string, claims: ParticipantClaimCounts): void;
  setBoardSyncStatus(roomId: string, status: BoardSyncStatus): void;
  publishSession(roomId: string, session: GameSession): void;
  createRuntimeCallbacks(roomId: string): {
    onSessionSnapshot: (session: GameSession) => void;
    onBoardSyncStatus: (status: BoardSyncStatus) => void;
    onOwnershipReturned: (session: GameSession) => void;
  };
  returnOwnership(roomId: string, session: GameSession): void;
  peekReturnedSession(roomId: string): GameSession | null;
  takeReturnedSession(roomId: string): GameSession | null;
  supersedeRoomCleanup(roomId: string): void;
  waitForRoomCleanup(roomId: string): Promise<void>;
  closeRoom(roomId: string, options?: { deleteLocalRoom?: boolean; awaitLocalCleanup?: boolean }): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export const isMultiplayerRoomReusableForQrScan = (room: MultiplayerRoomState | null): room is MultiplayerRoomState & { session: GameSession } => Boolean(
  room &&
  room.runtime &&
  room.session &&
  (room.role === 'host' || room.role === 'player')
);

const snapshot = (state: MultiplayerRoomState): MultiplayerRoomState => ({
  ...state,
  // Keep the underlying registration state for when the last channel closes.
  status: state.role === 'host' && state.status === 'reconnecting' && state.connectionCount > 0
    ? 'connected' : state.status,
  routes: state.runtime?.getRoutes?.(),
  returnedSession: state.returnedSession ? JSON.parse(JSON.stringify(state.returnedSession)) as GameSession : undefined,
  session: state.session ? JSON.parse(JSON.stringify(state.session)) as GameSession : undefined,
});

/**
 * Keeps P2P rooms alive independently of a mounted score-sheet view. A UI can
 * attach and detach freely; only an explicit close stops the transport.
 */
export const createMultiplayerSessionManager = (
  store: Pick<typeof multiplayerLocalStore, 'purgeOwnedRoomData'> = multiplayerLocalStore,
): MultiplayerSessionManager => {
  const rooms = new Map<string, MultiplayerRoomState>();
  const cleanupTasks = new Map<string, Promise<void>>();
  const cleanupGenerations = new Map<string, number>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of Array.from(listeners)) {
      try {
        listener();
      } catch (err) {
        console.error('[multiplayerSessionManager] Listener error:', err);
      }
    }
  };
  const get = (roomId: string) => {
    const state = rooms.get(roomId);
    return state ? snapshot(state) : null;
  };

  return {
    register(roomId, runtime, status = 'connected') {
      const existing = rooms.get(roomId);
      if (existing && existing.runtime !== runtime) {
        try {
          existing.runtime?.stop();
        } catch (e) {
          console.warn('[multiplayerSessionManager] Failed to stop existing runtime during re-registration:', e);
        }
      }
      const runtimeSession = runtime.role === 'host' ? runtime.session.session : runtime.session.session;
      const connectionCount = (runtime as Partial<ManagedMultiplayerRuntime>).getConnectionCount?.() ?? 0;
      const participantClaims = (runtime as Partial<ManagedMultiplayerRuntime>).getParticipantClaims?.() ?? {};
      const state: MultiplayerRoomState = { roomId, role: runtime.role, status, isViewAttached: false, runtime, session: runtimeSession, connectionCount, participantClaims, hasUnpublishedBoardUpdate: false, boardSyncStatus: 'synced' };
      rooms.set(roomId, state);
      notify();
      return snapshot(state);
    },
    get,
    attachView(roomId) {
      const state = rooms.get(roomId);
      if (!state) return null;
      state.isViewAttached = true;
      notify();
      return snapshot(state);
    },
    detachView(roomId) {
      const state = rooms.get(roomId);
      if (!state || !state.runtime) return;
      state.isViewAttached = false;
      notify();
    },
    setConnectionStatus(roomId, status) {
      const state = rooms.get(roomId);
      if (!state || !state.runtime) return;
      state.status = status;
      notify();
    },
    setConnectionCount(roomId, connectionCount) {
      const state = rooms.get(roomId);
      if (!state || !state.runtime) return;
      state.connectionCount = Math.max(0, connectionCount);
      // Host readiness comes from registration with either transport.
      if (state.role === 'player') state.status = state.connectionCount > 0 ? 'connected' : 'reconnecting';
      notify();
    },
    setParticipantClaims(roomId, claims) {
      const state = rooms.get(roomId);
      if (!state || !state.runtime) return;
      state.participantClaims = { ...claims };
      notify();
    },
    setBoardSyncStatus(roomId, status) {
      const state = rooms.get(roomId);
      if (!state || !state.runtime || state.role !== 'host' || state.boardSyncStatus === status) return;
      state.boardSyncStatus = status;
      state.hasUnpublishedBoardUpdate = status !== 'synced';
      notify();
    },
    publishSession(roomId, session) {
      const state = rooms.get(roomId);
      if (!state || !state.runtime) return;
      state.session = JSON.parse(JSON.stringify(session)) as GameSession;
      notify();
    },
    createRuntimeCallbacks(roomId) {
      return {
        onSessionSnapshot: (session) => { this.publishSession(roomId, session); },
        onBoardSyncStatus: (status) => { this.setBoardSyncStatus(roomId, status); },
        onOwnershipReturned: (session) => { this.returnOwnership(roomId, session); },
      };
    },
    returnOwnership(roomId, session) {
      const state = rooms.get(roomId);
      if (!state) return;
      state.runtime?.stop();
      state.runtime = null;
      state.status = 'ownership-returned';
      state.returnedSession = JSON.parse(JSON.stringify(session)) as GameSession;
      state.session = undefined;
      notify();
    },
    peekReturnedSession(roomId) {
      const state = rooms.get(roomId);
      if (!state?.returnedSession) return null;
      return JSON.parse(JSON.stringify(state.returnedSession)) as GameSession;
    },
    takeReturnedSession(roomId) {
      const state = rooms.get(roomId);
      if (!state?.returnedSession) return null;
      const session = JSON.parse(JSON.stringify(state.returnedSession)) as GameSession;
      rooms.delete(roomId);
      notify();
      return session;
    },
    supersedeRoomCleanup(roomId) {
      cleanupGenerations.set(roomId, (cleanupGenerations.get(roomId) ?? 0) + 1);
    },
    async waitForRoomCleanup(roomId) {
      await cleanupTasks.get(roomId);
    },
    async closeRoom(roomId, options) {
      const cleanupGeneration = cleanupGenerations.get(roomId) ?? 0;
      const previousCleanup = cleanupTasks.get(roomId) ?? Promise.resolve();
      let drain = Promise.resolve();
      const state = rooms.get(roomId);
      if (state) {
        const runtime = state.runtime;
        rooms.delete(roomId);
        try {
          runtime?.stop();
        } catch (err) {
          console.warn('[multiplayerSessionManager] Failed to stop runtime during close:', err);
        }
        notify();
        try {
          drain = Promise.resolve(runtime?.whenIdle?.()).catch((err) => {
            console.warn('[multiplayerSessionManager] Failed to drain runtime during close:', err);
          });
        } catch (err) {
          console.warn('[multiplayerSessionManager] Failed to drain runtime during close:', err);
        }
      }
      // Track the entire drain before yielding. Non-blocking leave must not hold
      // UI guards, and a fresh QR join must be able to supersede this purge.
      const cleanup = Promise.all([previousCleanup, drain]).then(() => {
        if (!options?.deleteLocalRoom || (cleanupGenerations.get(roomId) ?? 0) !== cleanupGeneration) return;
        return store.purgeOwnedRoomData(roomId,
          () => (cleanupGenerations.get(roomId) ?? 0) === cleanupGeneration);
      }).catch((err) => {
        console.warn('[multiplayerSessionManager] Failed to purge local room data on close:', err);
      });
      const trackedCleanup = cleanup.finally(() => {
        if (cleanupTasks.get(roomId) === trackedCleanup) cleanupTasks.delete(roomId);
      });
      cleanupTasks.set(roomId, trackedCleanup);
      if (options?.awaitLocalCleanup !== false) await trackedCleanup;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
};

/** Application-level owner. It is intentionally outside SessionView. */
export const multiplayerSessionManager = createMultiplayerSessionManager();
