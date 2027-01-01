import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installRoomCrypto, testFragment, testInvitation } from '../test/roomInvitationFixture';
import { useMultiplayerRoomLifecycle } from './useMultiplayerRoomLifecycle';
import { createMultiplayerHostRoomRuntime, createMultiplayerPlayerRoomRuntime, restoreMultiplayerHostRoomRuntime, restoreMultiplayerPlayerRoomRuntime } from '../features/multiplayer/multiplayerRoomRuntime';
import { getOrCreateMultiplayerDeviceId } from '../features/multiplayer/multiplayerDeliveryStore';
import { createLocalScoreStateSyncAdapter } from '../features/multiplayer/multiplayerLocalStore';
import { createMultiplayerP2PRuntimeTransport } from '../features/multiplayer/multiplayerP2PRuntimeTransport';
import { multiplayerSessionManager } from '../features/multiplayer/multiplayerSessionManager';
import { saveParticipantBinding } from '../features/multiplayer/multiplayerParticipantBinding';
import { releaseMultiplayerRoomOwnership, retainMultiplayerCompletionRelay } from '../features/multiplayer/multiplayerPersistence';

const mocks = vi.hoisted(() => {
  const transport = {
    joinRoom: vi.fn(),
    stop: vi.fn(),
    setConnectionChangeHandler: vi.fn(),
  };
  const runtime = {
    role: 'player',
    session: { template: { id: 'template-1' }, session: { id: 'session-1', status: 'active' } },
    stop: vi.fn(),
    start: vi.fn(),
    leaveRoom: vi.fn(),
    controller: { isActive: vi.fn(() => true) },
    restoreParticipantBinding: vi.fn(async () => true),
    receive: vi.fn(async () => true),
  };
  const hostRuntime = {
    role: 'host',
    session: runtime.session,
    start: vi.fn(),
    stop: vi.fn(),
    controller: { complete: vi.fn() },
  };
  const state: any = {
    adapterOptions: null as any,
    managedRoom: null as any,
    transport,
    runtime,
    hostRuntime,
    isCurrentClaim: true,
    supersedeListener: null,
    roomRecord: null,
  };
  state.closeRoom = vi.fn(async () => {
    state.managedRoom?.runtime?.stop?.();
    state.managedRoom = null;
  });
  state.register = vi.fn((_roomId: string, nextRuntime: any, status = 'connected') => {
    state.managedRoom = { role: nextRuntime.role, runtime: nextRuntime, session: nextRuntime.session.session, status };
  });
  state.claim = vi.fn((roomId: string) => ({ ownerId: 'tab-1', generation: `claim-${state.claim.mock.calls.length}`, roomId, claimedAt: 1 }));
  return state;
});

vi.mock('peerjs', () => ({ default: class Peer {} }));
vi.mock('../components/modals/InAppBrowserGuide', () => ({ isInAppBrowser: () => false }));
vi.mock('../features/multiplayer/multiplayerLocalStore', () => ({
  createLocalScoreStateSyncAdapter: vi.fn((_roomId, _role, options) => {
    mocks.adapterOptions = options;
    return {};
  }),
  multiplayerLocalStore: {
    getRoomBySessionId: vi.fn(async () => mocks.roomRecord),
    getRoom: vi.fn(async () => mocks.roomRecord),
  },
}));
vi.mock('../features/multiplayer/multiplayerDeliveryStore', () => ({
  getOrCreateMultiplayerDeviceId: vi.fn(async () => 'device-1'),
  multiplayerDeliveryStore: {},
}));
vi.mock('../features/multiplayer/multiplayerParticipantBinding', () => ({
  multiplayerParticipantBindingStore: { get: vi.fn(async () => null) },
  participantBindingKey: vi.fn(() => 'binding-1'),
  saveParticipantBinding: vi.fn(async () => undefined),
}));
vi.mock('../features/multiplayer/multiplayerP2PRuntimeTransport', () => ({
  createMultiplayerP2PRuntimeTransport: vi.fn(options => {
    mocks.hostReady = options.onHostReadyChange;
    return mocks.transport;
  }),
}));
vi.mock('../features/multiplayer/multiplayerRoomRuntime', () => ({
  createMultiplayerHostRoomRuntime: vi.fn(),
  createMultiplayerPlayerRoomRuntime: vi.fn(async () => mocks.runtime),
  restoreMultiplayerHostRoomRuntime: vi.fn(),
  restoreMultiplayerPlayerRoomRuntime: vi.fn(),
}));
vi.mock('../features/multiplayer/multiplayerSessionManager', () => ({
  multiplayerSessionManager: {
    get: vi.fn(() => mocks.managedRoom),
    waitForRoomCleanup: vi.fn(async () => undefined),
    supersedeRoomCleanup: vi.fn(),
    closeRoom: mocks.closeRoom,
    register: mocks.register,
    createRuntimeCallbacks: vi.fn(() => ({ onSessionSnapshot: vi.fn(), onOwnershipReturned: vi.fn() })),
    setConnectionCount: vi.fn(),
    setParticipantClaims: vi.fn(),
    setConnectionStatus: vi.fn((_roomId, status) => {
      if (mocks.managedRoom) mocks.managedRoom.status = status;
    }),
    subscribe: vi.fn(() => () => undefined),
    takeReturnedSession: vi.fn(() => null),
  },
}));
vi.mock('../features/multiplayer/multiplayerPersistence', () => ({
  MULTIPLAYER_COMPLETION_RELAY_TTL_MS: 5 * 60 * 1000,
  releaseMultiplayerRoomOwnership: vi.fn(),
  retainMultiplayerCompletionRelay: vi.fn(),
}));
vi.mock('../features/multiplayer/multiplayerTabCoordinator', () => ({
  createMultiplayerTabCoordinator: vi.fn(() => ({
    claim: mocks.claim,
    isCurrent: vi.fn(() => mocks.isCurrentClaim),
    release: vi.fn(),
    subscribe: vi.fn((listener) => {
      mocks.supersedeListener = listener;
      return () => { mocks.supersedeListener = null; };
    }),
  })),
}));
vi.mock('../features/multiplayer/sessionDeletionEvents', () => ({ subscribeToSessionDeletion: vi.fn(() => () => undefined) }));
vi.mock('../db', () => ({ db: { sessions: { get: vi.fn(async () => undefined) } } }));

const appData = {
  isDbReady: true,
  activeSessions: [],
  resumeSessionById: vi.fn(async () => true),
  updateSession: vi.fn(),
  currentSession: null,
  activeTemplate: null,
} as any;
const enterActiveSession = vi.fn();
const returnToDashboard = vi.fn();
const showToast = vi.fn();
const tApp = ((key: string) => key) as any;
const bindingRecord = {
  id: 'binding-1', roomId: 'room-1', sessionId: 'session-1', deviceId: 'device-1',
  playerId: 'p1', playerIds: ['p1'], updatedAt: 1,
};

const renderLifecycle = () => renderHook(() => useMultiplayerRoomLifecycle({
  appData,
  enterActiveSession,
  returnToDashboard,
  showToast,
  tApp,
}));

describe('useMultiplayerRoomLifecycle QR integration', () => {
  beforeEach(installRoomCrypto);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    vi.useRealTimers();
    mocks.adapterOptions = null;
    mocks.managedRoom = null;
    mocks.isCurrentClaim = true;
    mocks.supersedeListener = null;
    mocks.roomRecord = null;
    mocks.transport.joinRoom.mockReset();
    mocks.transport.stop.mockReset();
    mocks.transport.setConnectionChangeHandler.mockClear();
    mocks.runtime.stop.mockReset();
    mocks.runtime.start.mockReset();
    mocks.runtime.leaveRoom.mockReset();
    mocks.runtime.controller.isActive.mockReset().mockReturnValue(true);
    mocks.runtime.restoreParticipantBinding.mockReset().mockResolvedValue(true);
    mocks.runtime.receive.mockReset().mockResolvedValue(true);
    mocks.hostReady = undefined;
    mocks.hostRuntime.start.mockReset().mockImplementation(() => mocks.hostReady?.(true));
    mocks.hostRuntime.stop.mockReset();
    mocks.hostRuntime.controller.complete.mockReset();
    vi.mocked(releaseMultiplayerRoomOwnership).mockReset();
    vi.mocked(retainMultiplayerCompletionRelay).mockReset();
    vi.mocked(createMultiplayerHostRoomRuntime).mockReset().mockResolvedValue(mocks.hostRuntime);
    vi.mocked(getOrCreateMultiplayerDeviceId).mockReset().mockResolvedValue('device-1');
    vi.mocked(createLocalScoreStateSyncAdapter).mockClear();
    vi.mocked(createMultiplayerP2PRuntimeTransport).mockClear();
    vi.mocked(createMultiplayerPlayerRoomRuntime).mockClear();
    vi.mocked(restoreMultiplayerHostRoomRuntime).mockClear();
    vi.mocked(restoreMultiplayerPlayerRoomRuntime).mockClear();
    mocks.closeRoom.mockClear();
    mocks.register.mockClear();
    mocks.claim.mockClear();
    enterActiveSession.mockClear();
    returnToDashboard.mockClear();
    showToast.mockClear();
    appData.resumeSessionById.mockClear();
    appData.updateSession.mockClear();
    vi.mocked(saveParticipantBinding).mockReset().mockResolvedValue(bindingRecord);
    vi.mocked(multiplayerSessionManager.setConnectionStatus).mockClear();
    sessionStorage.clear();
    delete (window as typeof window & { __boardGameScorePadMultiplayerJoinRoomId?: string }).__boardGameScorePadMultiplayerJoinRoomId;
    window.history.replaceState({}, '', '/');
    appData.isDbReady = true;
    appData.activeSessions = [];
    appData.currentSession = null;
    appData.activeTemplate = null;
  });

  const startPendingJoin = async () => {
    appData.activeSessions = [{ id: 'session-1', status: 'active' }] as any;
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
    await act(async () => {
      await mocks.adapterOptions.onRemoteBootstrap(
        { package: { revision: 1 } },
        { templateForSession: { id: 'template-1' }, session: { id: 'session-1', status: 'active' } },
      );
    });
    await waitFor(() => expect(result.current.pendingMultiplayerJoin?.roomId).toBe('room-1'));
    return result;
  };

  it.each(['', '#relay=broken'])('rejects a scan without a valid invitation before changing room ownership (%s)', async hash => {
    window.history.replaceState({}, '', '/?room=room-1&keep=1' + hash);
    renderLifecycle();
    await waitFor(() => expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_rescan', type: 'warning' }));
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.closeRoom).not.toHaveBeenCalled();
    expect(createMultiplayerP2PRuntimeTransport).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?keep=1');
  });

  it('passes only the scanned relay invitation to the join and removes it from the address bar', async () => {
    const channel = 'a'.repeat(64);
    const key = 'b'.repeat(64);
    window.history.replaceState({}, '', `/?room=room-1&resumeRoom=room-1&keep=1#relay=${channel}.${key}`);
    const { unmount } = renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
    expect(vi.mocked(createMultiplayerP2PRuntimeTransport).mock.calls[0][0].relay).toEqual({ channel, key });
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?keep=1');
    unmount();
  });

  describe('host room confirmation', () => {
    beforeEach(() => {
      appData.currentSession = { id: 'session-1', status: 'active', templateId: 'template-1', players: [] };
      appData.activeTemplate = { id: 'template-1', name: 'Game', columns: [] };
      appData.activeSessions = [appData.currentSession];
      mocks.hostRuntime.session = { template: appData.activeTemplate, session: appData.currentSession };
    });

    it('only shows the introduction until the user confirms, and cancelling has no room side effects', async () => {
      const { result } = renderLifecycle();
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });
      act(() => result.current.handleOpenMultiplayerRoom());

      expect(result.current.isMultiplayerRoomModalOpen).toBe(true);
      expect(result.current.multiplayerJoinUrl).toBe('');
      expect((window as any).__boardGameScorePadMultiplayerActive).toBe(false);
      act(() => result.current.handleCloseMultiplayerRoomModal());
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });

      expect(result.current.isMultiplayerRoomModalOpen).toBe(false);
      expect(result.current.activeMultiplayerRoom).toBeNull();
      expect(getOrCreateMultiplayerDeviceId).not.toHaveBeenCalled();
      expect(createLocalScoreStateSyncAdapter).not.toHaveBeenCalled();
      expect(createMultiplayerP2PRuntimeTransport).not.toHaveBeenCalled();
      expect(createMultiplayerHostRoomRuntime).not.toHaveBeenCalled();
      expect(mocks.register).not.toHaveBeenCalled();
      expect(mocks.closeRoom).not.toHaveBeenCalled();
    });

    it('creates only one room on confirmation and reopens the same QR without creating another room', async () => {
      let finishDeviceId!: (deviceId: string) => void;
      vi.mocked(getOrCreateMultiplayerDeviceId).mockImplementationOnce(() => new Promise(resolve => { finishDeviceId = resolve; }));
      const { result } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      let opening!: Promise<void>;
      act(() => {
        opening = result.current.handleCreateMultiplayerRoom();
        void result.current.handleCreateMultiplayerRoom();
      });
      expect(result.current.isOpeningMultiplayerRoom).toBe(true);
      expect(getOrCreateMultiplayerDeviceId).toHaveBeenCalledTimes(1);
      expect(createMultiplayerHostRoomRuntime).not.toHaveBeenCalled();
      await act(async () => { finishDeviceId('device-1'); await opening; });

      expect(createMultiplayerHostRoomRuntime).toHaveBeenCalledWith(expect.objectContaining({
        hostDeviceId: 'device-1', session: appData.currentSession, template: appData.activeTemplate,
      }));
      expect(mocks.hostRuntime.start).toHaveBeenCalledTimes(1);
      expect(mocks.register).toHaveBeenCalledTimes(1);
      expect(result.current.isOpeningMultiplayerRoom).toBe(false);
      expect(result.current.isMultiplayerRoomModalOpen).toBe(true);
      const joinUrl = result.current.multiplayerJoinUrl;
      expect(new URL(joinUrl).searchParams.get('room')).toBe(result.current.activeMultiplayerRoom?.roomId);
      act(() => result.current.handleCloseMultiplayerRoomModal());
      act(() => result.current.handleOpenMultiplayerRoom());
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });

      expect(result.current.multiplayerJoinUrl).toBe(joinUrl);
      expect(result.current.isMultiplayerRoomModalOpen).toBe(true);
      expect(createMultiplayerHostRoomRuntime).toHaveBeenCalledTimes(1);
      expect(mocks.hostRuntime.stop).not.toHaveBeenCalled();
    });

    // Web Crypto can finish after React flushes its updates. Wait for the
    // actual host start, keeping confirmation and the timeout under test control.
    const startUnconfirmedHost = async (createRoom: () => Promise<void>) => {
      const started = new Promise<void>(resolve => {
        mocks.hostRuntime.start.mockImplementationOnce(() => resolve());
      });
      let opening!: Promise<void>;
      await act(async () => {
        opening = createRoom();
        await started;
      });
      expect(mocks.hostRuntime.start).toHaveBeenCalledOnce();
      return { opening };
    };

    it('waits for the host confirmation and hides the same QR during a reconnect', async () => {
      const { result, rerender } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      const { opening } = await startUnconfirmedHost(result.current.handleCreateMultiplayerRoom);
      expect(result.current.isOpeningMultiplayerRoom).toBe(true);
      expect(result.current.multiplayerJoinUrl).toBe('');
      await act(async () => { mocks.hostReady(true); await opening; });
      const url = result.current.multiplayerJoinUrl;
      expect(new URL(url).searchParams.get('room')).toBe(result.current.activeMultiplayerRoom?.roomId);
      mocks.managedRoom.routes = { directReady: false, relayReady: false };
      rerender();
      expect(result.current.multiplayerJoinUrl).toBe('');
      mocks.managedRoom.routes.relayReady = true;
      rerender();
      expect(result.current.multiplayerJoinUrl).toBe(url);
      mocks.hostReady(false);
      rerender();
      expect(result.current.multiplayerJoinUrl).toBe('');
      mocks.hostReady(true);
      rerender();
      expect(result.current.multiplayerJoinUrl).toBe(url);
    });

    it.each(['close', 'timeout'] as const)('stops an unconfirmed host on %s and lets the user retry', async reason => {
      vi.useFakeTimers();
      const { result } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      const { opening } = await startUnconfirmedHost(result.current.handleCreateMultiplayerRoom);
      await act(async () => {
        if (reason === 'close') result.current.handleCloseMultiplayerRoomModal();
        else await vi.advanceTimersByTimeAsync(15_000);
        await opening;
      });
      expect(mocks.hostRuntime.stop).toHaveBeenCalledOnce();
      expect(result.current.isOpeningMultiplayerRoom).toBe(false);
      expect(result.current.hasMultiplayerRoomOpenError).toBe(reason === 'timeout');
      expect(result.current.activeMultiplayerRoom).toBeNull();
      expect(result.current.multiplayerJoinUrl).toBe('');
      act(() => result.current.handleOpenMultiplayerRoom());
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });
      expect(result.current.multiplayerJoinUrl).toContain('?room=');
    });

    it('does not bootstrap or connect after closing during device-ID loading', async () => {
      let finishDeviceId!: (deviceId: string) => void;
      vi.mocked(getOrCreateMultiplayerDeviceId).mockImplementationOnce(() => new Promise(resolve => { finishDeviceId = resolve; }));
      const { result } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      let opening!: Promise<void>;
      act(() => { opening = result.current.handleCreateMultiplayerRoom(); });
      act(() => result.current.handleCloseMultiplayerRoomModal());
      await act(async () => { finishDeviceId('device-1'); await opening; });

      expect(createMultiplayerP2PRuntimeTransport).not.toHaveBeenCalled();
      expect(createMultiplayerHostRoomRuntime).not.toHaveBeenCalled();
      expect(result.current.activeMultiplayerRoom).toBeNull();
      expect(result.current.isMultiplayerRoomModalOpen).toBe(false);
      expect(result.current.isOpeningMultiplayerRoom).toBe(false);
    });

    it.each(['close', 'session-exit', 'unmount'] as const)('cleans up a late bootstrap after %s without starting its connection', async (cancellation) => {
      let finishBootstrap!: (runtime: any) => void;
      vi.mocked(createMultiplayerHostRoomRuntime).mockImplementationOnce(() => new Promise(resolve => { finishBootstrap = resolve; }));
      const { result, unmount } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      let opening!: Promise<void>;
      act(() => { opening = result.current.handleCreateMultiplayerRoom(); });
      await waitFor(() => expect(createMultiplayerHostRoomRuntime).toHaveBeenCalledTimes(1));
      act(() => {
        if (cancellation === 'close') result.current.handleCloseMultiplayerRoomModal();
        else if (cancellation === 'session-exit') result.current.prepareMultiplayerSessionExit();
        else unmount();
      });
      await act(async () => { finishBootstrap(mocks.hostRuntime); await opening; });

      expect(mocks.hostRuntime.start).not.toHaveBeenCalled();
      expect(mocks.register).not.toHaveBeenCalled();
      expect(mocks.transport.stop).toHaveBeenCalledTimes(1);
      const createdRoomId = vi.mocked(createMultiplayerHostRoomRuntime).mock.calls[0][0].roomId;
      expect(mocks.closeRoom).toHaveBeenCalledWith(createdRoomId, { deleteLocalRoom: true });
      if (cancellation !== 'unmount') {
        expect(result.current.activeMultiplayerRoom).toBeNull();
        expect(result.current.isMultiplayerRoomModalOpen).toBe(false);
        expect(result.current.isOpeningMultiplayerRoom).toBe(false);
      }
    });

    it('keeps creation errors in the introduction, cleans up, and permits a successful retry', async () => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.mocked(createMultiplayerHostRoomRuntime).mockRejectedValueOnce(new Error('bootstrap failed'));
      const { result } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });

      expect(result.current.hasMultiplayerRoomOpenError).toBe(true);
      expect(result.current.isMultiplayerRoomModalOpen).toBe(true);
      expect(result.current.isOpeningMultiplayerRoom).toBe(false);
      expect(result.current.activeMultiplayerRoom).toBeNull();
      expect(mocks.transport.stop).toHaveBeenCalledTimes(1);
      expect(mocks.closeRoom).toHaveBeenCalledTimes(1);
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });

      expect(result.current.hasMultiplayerRoomOpenError).toBe(false);
      expect(result.current.activeMultiplayerRoom?.role).toBe('host');
      expect(mocks.hostRuntime.start).toHaveBeenCalledTimes(1);
      expect(createMultiplayerHostRoomRuntime).toHaveBeenCalledTimes(2);
      warning.mockRestore();
    });
  });

  it.each([
    { persistedRoom: false, retained: true },
    { persistedRoom: true, retained: true },
    { persistedRoom: true, retained: false },
  ])('completes a host room with the existing cleanup policy, persistedRoom=$persistedRoom, retained=$retained', async ({ persistedRoom, retained }) => {
    vi.useFakeTimers();
    try {
      appData.currentSession = { id: 'session-1', status: 'active', templateId: 'template-1', players: [] };
      appData.activeTemplate = { id: 'template-1', name: 'Game', columns: [] };
      appData.activeSessions = [appData.currentSession];
      mocks.hostRuntime.session = { template: appData.activeTemplate, session: appData.currentSession };
      const completed = {
        finalSession: appData.currentSession, template: appData.activeTemplate, revision: 2, completedAt: 2,
      };
      mocks.hostRuntime.controller.complete.mockResolvedValue(completed);
      const ownedSession = { ...appData.currentSession, name: 'Returned local session' };
      vi.mocked(releaseMultiplayerRoomOwnership).mockResolvedValue(ownedSession);
      vi.mocked(retainMultiplayerCompletionRelay).mockResolvedValue(retained ? ownedSession : null);
      const { result } = renderLifecycle();
      act(() => result.current.handleOpenMultiplayerRoom());
      await act(async () => { await result.current.handleCreateMultiplayerRoom(); });
      const roomId = result.current.activeMultiplayerRoom!.roomId;
      mocks.roomRecord = persistedRoom ? { roomId, role: 'host' } : null;

      await act(async () => {
        expect(await result.current.releaseHostMultiplayerRoom()).toBe(!retained ? undefined : persistedRoom ? completed.finalSession : ownedSession);
      });
      expect(result.current.activeMultiplayerRoom).toBeNull();
      expect(result.current.isMultiplayerRoomModalOpen).toBe(false);
      expect(mocks.hostRuntime.controller.complete).toHaveBeenCalledTimes(1);
      expect(retainMultiplayerCompletionRelay).toHaveBeenCalledTimes(persistedRoom ? 1 : 0);
      expect(releaseMultiplayerRoomOwnership).toHaveBeenCalledTimes(persistedRoom ? 0 : 1);
      expect(mocks.closeRoom).toHaveBeenCalledTimes(persistedRoom && retained ? 0 : 1);

      act(() => vi.advanceTimersByTime(5 * 60 * 1000 - 1));
      expect(mocks.closeRoom).toHaveBeenCalledTimes(persistedRoom && retained ? 0 : 1);
      act(() => vi.advanceTimersByTime(1));
      expect(mocks.closeRoom).toHaveBeenCalledTimes(1);
      expect(mocks.closeRoom).toHaveBeenCalledWith(roomId, { deleteLocalRoom: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('confirms a player once without creating another runtime after bootstrap', async () => {
    const result = await startPendingJoin();

    await act(async () => { await result.current.handleConfirmMultiplayerPlayers(['p1', 'p1']); });

    expect(saveParticipantBinding).toHaveBeenCalledWith(expect.objectContaining({ playerIds: ['p1'] }));
    expect(saveParticipantBinding).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.restoreParticipantBinding).toHaveBeenCalledTimes(1);
    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(mocks.transport.setConnectionChangeHandler).toHaveBeenCalledTimes(1);
    expect(appData.resumeSessionById).toHaveBeenCalledTimes(1);
    expect(enterActiveSession).toHaveBeenCalledOnce();
    expect(result.current.activeMultiplayerRoom).toEqual({ roomId: 'room-1', role: 'player', playerIds: ['p1'] });
    expect(result.current.pendingMultiplayerJoin).toBeNull();
  });

  it('retains the connecting-runtime fallback when the bootstrap runtime is no longer registered', async () => {
    const result = await startPendingJoin();
    mocks.managedRoom = null;

    await act(async () => { await result.current.handleConfirmMultiplayerPlayers(['p1']); });

    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(2);
    expect(mocks.register).toHaveBeenLastCalledWith('room-1', mocks.runtime, 'connecting');
    expect(mocks.transport.setConnectionChangeHandler).toHaveBeenCalledTimes(2);
    expect(saveParticipantBinding).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.restoreParticipantBinding).toHaveBeenCalledTimes(1);
    expect(result.current.activeMultiplayerRoom?.role).toBe('player');
  });

  it('does not reopen a cancelled join after participant binding finishes', async () => {
    const result = await startPendingJoin();
    let finishSave!: () => void;
    vi.mocked(saveParticipantBinding).mockImplementationOnce(() => new Promise((resolve) => { finishSave = () => resolve(bindingRecord); }));

    let confirmation!: Promise<void>;
    act(() => { confirmation = result.current.handleConfirmMultiplayerPlayers(['p1']); });
    await waitFor(() => expect(saveParticipantBinding).toHaveBeenCalledTimes(1));
    act(() => result.current.handleCancelMultiplayerJoin());
    await act(async () => { finishSave(); await confirmation; });

    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(appData.resumeSessionById).not.toHaveBeenCalled();
    expect(enterActiveSession).not.toHaveBeenCalled();
    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.leaveRoom).not.toHaveBeenCalled();
    expect(mocks.closeRoom).toHaveBeenCalled();
  });

  it('does not reopen a join superseded by another tab during participant binding', async () => {
    const result = await startPendingJoin();
    let finishSave!: () => void;
    vi.mocked(saveParticipantBinding).mockImplementationOnce(() => new Promise((resolve) => { finishSave = () => resolve(bindingRecord); }));

    let confirmation!: Promise<void>;
    act(() => { confirmation = result.current.handleConfirmMultiplayerPlayers(['p1']); });
    await waitFor(() => expect(saveParticipantBinding).toHaveBeenCalledTimes(1));
    mocks.isCurrentClaim = false;
    act(() => mocks.supersedeListener({ ownerId: 'tab-2', generation: 'new', roomId: 'room-1', claimedAt: 2 }));
    await act(async () => { finishSave(); await confirmation; });

    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(appData.resumeSessionById).not.toHaveBeenCalled();
    expect(enterActiveSession).not.toHaveBeenCalled();
    expect(returnToDashboard).toHaveBeenCalledTimes(1);
  });

  it('cleans up when saved participant claims cannot be restored', async () => {
    const result = await startPendingJoin();
    mocks.runtime.restoreParticipantBinding.mockResolvedValueOnce(false);

    await act(async () => { await result.current.handleConfirmMultiplayerPlayers(['p1']); });

    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1', { deleteLocalRoom: true });
    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(appData.resumeSessionById).not.toHaveBeenCalled();
    expect(enterActiveSession).not.toHaveBeenCalled();
  });

  it('leaves a confirmed participant room with one runtime close', async () => {
    const result = await startPendingJoin();
    await act(async () => { await result.current.handleConfirmMultiplayerPlayers(['p1']); });

    await act(async () => { await result.current.releaseParticipantMultiplayerRoom(); });

    expect(mocks.runtime.leaveRoom).toHaveBeenCalledTimes(1);
    expect(mocks.closeRoom).toHaveBeenCalledTimes(1);
    expect(appData.updateSession).toHaveBeenCalledWith(mocks.runtime.session.session, {
      template: mocks.runtime.session.template,
    });
    expect(appData.updateSession.mock.invocationCallOrder[0]).toBeLessThan(mocks.closeRoom.mock.invocationCallOrder[0]);
    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1', { deleteLocalRoom: true, awaitLocalCleanup: false });
  });

  it('clears participant UI and join intent before slow cleanup finishes', async () => {
    const result = await startPendingJoin();
    await act(async () => { await result.current.handleConfirmMultiplayerPlayers(['p1']); });
    let finishCleanup!: () => void;
    mocks.closeRoom.mockImplementationOnce(() => new Promise<void>(resolve => { finishCleanup = resolve; }));
    act(() => result.current.setIsMultiplayerParticipantRoomModalOpen(true));
    let leaving!: Promise<void>;
    act(() => { leaving = result.current.releaseParticipantMultiplayerRoom(); });
    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(result.current.isMultiplayerParticipantRoomModalOpen).toBe(false);
    expect(result.current.isJoiningMultiplayer).toBe(false);
    expect(sessionStorage.getItem('boardgame-scorepad-pending-room-join')).toBeNull();
    await act(async () => { finishCleanup(); await leaving; });
    expect(result.current.activeMultiplayerRoom).toBeNull();
  });

  it('closes a confirmed participant room when its session is deleted', async () => {
    const result = await startPendingJoin();
    await act(async () => { await result.current.handleConfirmMultiplayerPlayers(['p1']); });
    mocks.roomRecord = { roomId: 'room-1', sessionId: 'session-1', role: 'player' };

    await act(async () => { await result.current.releaseMultiplayerRoomForSession('session-1'); });

    expect(mocks.runtime.leaveRoom).toHaveBeenCalledTimes(1);
    expect(mocks.closeRoom).toHaveBeenCalledTimes(1);
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1', { deleteLocalRoom: true });
    expect(result.current.activeMultiplayerRoom).toBeNull();
  });

  it('does not replay a stored join intent after a page reload without a QR URL', async () => {
    sessionStorage.setItem('boardgame-scorepad-pending-room-join', JSON.stringify({ roomId: 'room-1', createdAt: Date.now(), fragment: testFragment }));

    renderLifecycle();

    await waitFor(() => expect(sessionStorage.getItem('boardgame-scorepad-pending-room-join')).toBeNull());
    expect(mocks.transport.joinRoom).not.toHaveBeenCalled();
  });

  it('replays a stored join intent exactly once after a service-worker update reload', async () => {
    sessionStorage.setItem('boardgame-scorepad-pending-room-join', JSON.stringify({ roomId: 'room-1', createdAt: Date.now(), fragment: testFragment }));
    sessionStorage.setItem('boardgame-scorepad-update-room-join', JSON.stringify({ roomId: 'room-1', createdAt: Date.now() }));

    renderLifecycle();

    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
    expect(sessionStorage.getItem('boardgame-scorepad-update-room-join')).toBeNull();
  });

  it('uses the cross-version QR fallback during a reload', async () => {
    sessionStorage.setItem('boardgame-scorepad-pending-room-join', JSON.stringify({ roomId: 'room-1', createdAt: Date.now(), fragment: testFragment }));
    window.history.replaceState({}, '', '/?resumeRoom=room-1');
    const navigationSpy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'reload' } as PerformanceNavigationTiming]);
    try {
      renderLifecycle();
      await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
      expect(window.location.search).toBe('');
    } finally {
      navigationSpy.mockRestore();
    }
  });

  it('does not use the cross-version QR fallback during a normal reopen', async () => {
    sessionStorage.setItem('boardgame-scorepad-pending-room-join', JSON.stringify({ roomId: 'room-1', createdAt: Date.now(), fragment: testFragment }));
    window.history.replaceState({}, '', '/?resumeRoom=room-1');
    const navigationSpy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'navigate' } as PerformanceNavigationTiming]);
    try {
      renderLifecycle();
      await waitFor(() => expect(window.location.search).toBe(''));
      expect(mocks.transport.joinRoom).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('boardgame-scorepad-pending-room-join')).toBeNull();
    } finally {
      navigationSpy.mockRestore();
    }
  });

  it('shows the player picker before the deadline and continues accepting automatic templates after the QR join ends', async () => {
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));

    await act(async () => {
      await mocks.adapterOptions.onRemoteBootstrap(
        { package: { revision: 1 } },
        { templateForSession: { id: 'template-1' }, session: { id: 'session-1', status: 'active' } },
      );
    });

    expect(mocks.register).toHaveBeenCalled();
    expect(mocks.register).toHaveBeenCalledWith('room-1', mocks.runtime, 'connected');
    await waitFor(() => expect(result.current.pendingMultiplayerJoin?.roomId).toBe('room-1'));
    expect(mocks.transport.stop).not.toHaveBeenCalled();
    appData.resumeSessionById.mockClear();
    mocks.runtime.receive.mockImplementationOnce(async () => {
      mocks.runtime.session.template = { id: 'template-1', name: 'Updated' };
      return true;
    });
    const update = { type: 'room:bootstrap', roomId: 'room-1', package: { revision: 2 } };
    await act(async () => { expect(await mocks.adapterOptions.applyRemoteBootstrap(update)).toBe(true); });
    expect(mocks.runtime.receive).toHaveBeenCalledWith(update);
    expect(appData.resumeSessionById).toHaveBeenCalledWith('session-1', expect.any(Function));
    const shouldActivate = appData.resumeSessionById.mock.calls[0][1];
    expect(shouldActivate()).toBe(true);
    mocks.runtime.controller.isActive.mockReturnValue(false);
    expect(shouldActivate()).toBe(false);
    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(1);
  });

  it('creates and registers only one player runtime when bootstrap delivery overlaps', async () => {
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));

    const bootstrap = { package: { revision: 1 } };
    const persisted = { templateForSession: { id: 'template-1' }, session: { id: 'session-1', status: 'active' } };
    await act(async () => {
      await Promise.all([
        mocks.adapterOptions.onRemoteBootstrap(bootstrap, persisted),
        mocks.adapterOptions.onRemoteBootstrap(bootstrap, persisted),
      ]);
    });

    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(1);
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(mocks.transport.stop).not.toHaveBeenCalled();
  });

  it('clears a rejected player runtime creation and accepts another bootstrap without an unhandled rejection', async () => {
    const error = new Error('player runtime creation failed');
    vi.mocked(createMultiplayerPlayerRoomRuntime).mockRejectedValueOnce(error);
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));

    const bootstrap = { package: { revision: 1 } };
    await act(async () => {
      await expect(mocks.adapterOptions.onRemoteBootstrap(bootstrap)).rejects.toBe(error);
    });
    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(mocks.register).not.toHaveBeenCalled();

    await act(async () => { await mocks.adapterOptions.onRemoteBootstrap(bootstrap); });
    expect(createMultiplayerPlayerRoomRuntime).toHaveBeenCalledTimes(2);
    expect(mocks.register).toHaveBeenCalledTimes(1);
    expect(result.current.pendingMultiplayerJoin?.roomId).toBe('room-1');
  });

  it.each([false, true])('reports completion and warns about unconfirmed scores when pending = %s', async hadPending => {
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
    await act(async () => {
      await mocks.adapterOptions.onRemoteBootstrap(
        { package: { revision: 1 } },
        { templateForSession: { id: 'template-1' }, session: { id: 'session-1', status: 'active' } },
      );
    });

    const runtimeOptions = vi.mocked(createMultiplayerPlayerRoomRuntime).mock.calls[0]?.[0];
    await act(async () => { await runtimeOptions?.onCompletionReceived?.(hadPending); });

    expect(multiplayerSessionManager.setConnectionStatus).toHaveBeenCalledWith('room-1', 'disconnected');
    expect(showToast).toHaveBeenCalledWith(hadPending
      ? { message: 'app_toast_multiplayer_unconfirmed', type: 'warning', duration: 10_000 }
      : { message: 'app_toast_multiplayer_room_ended', type: 'info' });
  });

  it('replaces an existing room runtime when the same QR code is scanned again', async () => {
    mocks.managedRoom = { role: 'player', runtime: mocks.runtime, session: mocks.runtime.session.session };
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);

    renderLifecycle();

    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1');
    expect(mocks.runtime.stop).toHaveBeenCalledTimes(1);
  });

  it('stops an in-flight join and returns the superseded page to the dashboard', async () => {
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));

    mocks.isCurrentClaim = false;
    act(() => mocks.supersedeListener({ ownerId: 'tab-2', generation: 'new', roomId: 'room-1', claimedAt: 2 }));

    expect(mocks.transport.stop).toHaveBeenCalled();
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1');
    expect(returnToDashboard).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_moved_to_new_tab', type: 'info' });
  });

  it('starts a fresh QR join without waiting for stale destructive cleanup', async () => {
    let finishCleanup!: () => void;
    const cleanup = new Promise<void>((resolve) => { finishCleanup = resolve; });
    const manager = await import('../features/multiplayer/multiplayerSessionManager');
    vi.mocked(manager.multiplayerSessionManager.waitForRoomCleanup).mockReturnValueOnce(cleanup);
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    renderHook(() => useMultiplayerRoomLifecycle({
      appData,
      enterActiveSession,
      returnToDashboard,
      showToast,
      tApp,
    }));

    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));
    expect(manager.multiplayerSessionManager.supersedeRoomCleanup).toHaveBeenCalledWith('room-1');
    expect(showToast).not.toHaveBeenCalledWith({ message: 'app_toast_multiplayer_join_timeout', type: 'warning' });
    await act(async () => { finishCleanup(); await cleanup; await Promise.resolve(); });
    expect(mocks.transport.joinRoom).toHaveBeenCalledTimes(1);
  });

  it('abandons the old active participant runtime when one scan targets a different room', async () => {
    appData.isDbReady = false;
    mocks.roomRecord = {
      roomId: 'room-old', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'player', status: 'active', localRelay: testInvitation, revision: 2, createdAt: 1, updatedAt: 2,
    };
    mocks.managedRoom = { role: 'player', runtime: mocks.runtime, session: mocks.runtime.session.session };
    const { result, rerender } = renderLifecycle();
    await act(async () => { await result.current.tryRestoreMultiplayerRoom('session-1'); });
    expect(result.current.activeMultiplayerRoom?.roomId).toBe('room-old');

    mocks.transport.joinRoom.mockClear();
    window.history.replaceState({}, '', '/?room=room-new' + testFragment);
    appData.isDbReady = true;
    rerender();

    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-new'));
    expect(mocks.runtime.leaveRoom).toHaveBeenCalled();
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-old');
    expect(result.current.activeMultiplayerRoom).toBeNull();
  });

  it('returns to a usable state when transport startup throws', async () => {
    mocks.transport.joinRoom.mockImplementationOnce(() => { throw new Error('peer_start_failed'); });
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();

    await waitFor(() => expect(showToast).toHaveBeenCalledWith({
      message: 'app_toast_multiplayer_join_timeout',
      type: 'warning',
    }));
    expect(result.current.isJoiningMultiplayer).toBe(false);
    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(mocks.transport.stop).toHaveBeenCalled();
  });

  it('treats room completion before bootstrap as a final result instead of hanging', async () => {
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();
    await waitFor(() => expect(mocks.transport.joinRoom).toHaveBeenCalledWith('room-1'));

    await act(async () => {
      await mocks.adapterOptions.onRemoteCompletion({ type: 'session:completed', roomId: 'room-1' });
    });

    expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_room_ended', type: 'info' });
    expect(result.current.isJoiningMultiplayer).toBe(false);
    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(mocks.transport.stop).toHaveBeenCalled();
  });

  it('still lets the guest choose a player when the board arrives after the old three-second cutoff', async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_200); });
    expect(result.current.isJoiningMultiplayer).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
      await mocks.adapterOptions.onRemoteBootstrap({ package: { revision: 1 } });
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(result.current.pendingMultiplayerJoin?.roomId).toBe('room-1');
    expect(mocks.transport.stop).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('ignores a bootstrap that arrives after the QR deadline has already recovered the UI', async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, '', '/?room=room-1' + testFragment);
    const { result } = renderLifecycle();
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(result.current.isJoiningMultiplayer).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });

    await act(async () => {
      await mocks.adapterOptions.onRemoteBootstrap(
        { package: { revision: 1 } },
        { templateForSession: { id: 'template-1' }, session: { id: 'session-1', status: 'active' } },
      );
    });

    expect(result.current.pendingMultiplayerJoin).toBeNull();
    expect(mocks.register).not.toHaveBeenCalled();
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1', { deleteLocalRoom: false });
    expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_join_timeout', type: 'warning' });
  });

  it('does not restore a completed host relay as an active host room', async () => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'host', status: 'completed', revision: 2, createdAt: 1, updatedAt: 2,
    };
    mocks.managedRoom = { role: 'host', runtime: { role: 'host' }, session: { id: 'session-1', status: 'completed' } };
    appData.activeSessions = [{ id: 'session-1', status: 'active' }];
    const { result } = renderLifecycle();

    await act(async () => { await result.current.tryRestoreMultiplayerRoom('session-1'); });

    expect(result.current.activeMultiplayerRoom).toBeNull();
  });

  it('still restores an active host room', async () => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'host', status: 'active', revision: 2, createdAt: 1, updatedAt: 2,
    };
    mocks.managedRoom = { role: 'host', runtime: { role: 'host' }, session: { id: 'session-1', status: 'active' } };
    appData.activeSessions = [{ id: 'session-1', status: 'active' }];
    const { result } = renderLifecycle();

    await act(async () => { await result.current.tryRestoreMultiplayerRoom('session-1'); });

    expect(result.current.activeMultiplayerRoom).toEqual({ roomId: 'room-1', role: 'host' });
  });

  it('starts and registers a persisted host room that has no running runtime', async () => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'host', status: 'active', revision: 2, createdAt: 1, updatedAt: 2,
    };
    const runtime = { role: 'host', start: vi.fn(), stop: vi.fn(), session: mocks.runtime.session } as any;
    vi.mocked(restoreMultiplayerHostRoomRuntime).mockResolvedValueOnce(runtime);
    const { result, rerender } = renderLifecycle();

    await act(async () => { expect(await result.current.tryRestoreMultiplayerRoom('session-1')).toBe(true); });

    expect(mocks.register).toHaveBeenCalledWith('room-1', runtime, 'connecting');
    const access = vi.mocked(createMultiplayerP2PRuntimeTransport).mock.calls[0][0].relay;
    expect(access.key).toHaveLength(64);
    expect(access.owner).toHaveLength(64);
    expect(runtime.start).toHaveBeenCalledTimes(1);
    expect(result.current.activeMultiplayerRoom).toEqual({ roomId: 'room-1', role: 'host' });
    expect(result.current.multiplayerJoinUrl).toBe('');
    mocks.hostReady(true);
    rerender();
    expect(result.current.multiplayerJoinUrl).toContain('?room=room-1');
    const restore = vi.mocked(restoreMultiplayerHostRoomRuntime).mock.calls[0][0];
    act(() => restore.onHostSuperseded?.());
    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(mocks.closeRoom).toHaveBeenCalledWith('room-1');
    expect(returnToDashboard).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_moved_to_new_tab', type: 'info' });
  });

  it.each([
    ['is missing something', () => Promise.resolve(null)],
    ['cannot be read', () => Promise.reject(new Error('storage'))],
  ])('says so when a hosted room %s, and keeps its sheet closed', async (_, restore) => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'host', status: 'active', revision: 2, createdAt: 1, updatedAt: 2,
    };
    vi.mocked(restoreMultiplayerHostRoomRuntime).mockImplementationOnce(restore);
    const { result } = renderLifecycle();
    await act(async () => { expect(await result.current.tryRestoreMultiplayerRoom('session-1')).toBe(false); });
    expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_restore_failed', type: 'warning' });
    expect(result.current.activeMultiplayerRoom).toBeNull();
  });

  it('asks a legacy participant to rescan without connecting by public room ID or deleting their data', async () => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', role: 'player', status: 'active',
    };
    const { result } = renderLifecycle();
    await act(async () => { expect(await result.current.tryRestoreMultiplayerRoom('session-1')).toBe(false); });
    expect(showToast).toHaveBeenCalledWith({ message: 'app_toast_multiplayer_rescan', type: 'warning' });
    expect(createMultiplayerP2PRuntimeTransport).not.toHaveBeenCalled();
    expect(mocks.closeRoom).not.toHaveBeenCalled();
  });

  it('reclaims a persisted participant room before displaying it', async () => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'player', status: 'active', localRelay: testInvitation, revision: 2, createdAt: 1, updatedAt: 2,
    };
    vi.mocked(restoreMultiplayerPlayerRoomRuntime).mockResolvedValueOnce(mocks.runtime as any);
    const { result } = renderLifecycle();

    await act(async () => { expect(await result.current.tryRestoreMultiplayerRoom('session-1')).toBe(true); });

    expect(mocks.claim).toHaveBeenCalledWith('room-1');
    expect(mocks.register).toHaveBeenCalledWith('room-1', mocks.runtime, 'connecting');
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.restoreParticipantBinding).toHaveBeenCalledTimes(1);
    expect(result.current.activeMultiplayerRoom).toEqual({ roomId: 'room-1', role: 'player', playerIds: [] });
  });

  it('does not resurrect a participant room when another tab supersedes an in-flight restore', async () => {
    mocks.roomRecord = {
      roomId: 'room-1', sessionId: 'session-1', templateId: 'template-1', hostDeviceId: 'host-1',
      role: 'player', status: 'active', localRelay: testInvitation, revision: 2, createdAt: 1, updatedAt: 2,
    };
    let finishRestore!: (runtime: any) => void;
    vi.mocked(restoreMultiplayerPlayerRoomRuntime).mockImplementationOnce(() => new Promise((resolve) => {
      finishRestore = resolve;
    }));
    const { result } = renderLifecycle();

    let restoreResult!: Promise<boolean>;
    act(() => {
      restoreResult = result.current.tryRestoreMultiplayerRoom('session-1');
    });
    await waitFor(() => expect(mocks.claim).toHaveBeenCalledWith('room-1'));

    mocks.isCurrentClaim = false;
    act(() => mocks.supersedeListener({ ownerId: 'tab-2', generation: 'new', roomId: 'room-1', claimedAt: 2 }));
    await act(async () => {
      finishRestore(mocks.runtime);
      await restoreResult;
    });

    expect(result.current.activeMultiplayerRoom).toBeNull();
    expect(mocks.runtime.start).not.toHaveBeenCalled();
    expect(await restoreResult).toBe(false);
  });
});
