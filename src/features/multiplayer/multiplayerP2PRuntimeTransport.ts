import { P2PDataConnection, P2PPeerConstructor, createP2PHandshakeSync } from './p2pHandshakeSync';
import { MultiplayerRoomRuntimeTransport } from './multiplayerRoomRuntime';
import { ScoreStateSyncAdapter } from './scoreStateSyncAdapter';
import { createRelayPeer } from './relay/relayPeer';
import { trackWebRtcRoutes } from './webRtcRoute';
import { getRelayEndpoint, hasInvitation, type RelayAccess } from './relay/roomAccess';

const FALLBACK_DELAY_MS = 5_000;

/**
 * Adapts the established metadata-first P2P handshake to the room runtime.
 * Bootstrap transfer remains in ScoreStateSyncAdapter; score operations pass
 * through to the runtime as ordinary domain messages.
 */
export const createMultiplayerP2PRuntimeTransport = (options: {
  Peer: P2PPeerConstructor;
  relay: RelayAccess;
  adapter: ScoreStateSyncAdapter;
  peerOptions?: unknown;
  chunkSize?: number;
  forceInitialSync?: boolean;
  onHostReadyChange?: (ready: boolean) => void;
  logger?: (message: string, level?: 'info' | 'error') => void;
}): MultiplayerRoomRuntimeTransport => {
  if (!hasInvitation(options.relay)) throw new Error('multiplayer_invitation_required');
  let stopped = false;
  let receiver: ((message: unknown, connection?: unknown) => void | Promise<void>) | undefined;
  let connectionOpenHandler: (() => void | Promise<void>) | undefined;
  let connectionChangeHandler: ((connectionCount: number) => void | Promise<void>) | undefined;
  let connectionCloseHandler: ((connection: unknown) => void | Promise<void>) | undefined;
  let ownsRoom: (() => Promise<boolean>) | undefined;
  const endpoint = getRelayEndpoint();
  const ready = { direct: false, relay: false };
  let joining: string | undefined;
  let relayStarted = false;
  let activeRoute: 'direct' | 'relay' | undefined;
  let fallbackTimer: number | undefined;
  const count = () => direct.getConnectionCount() + (relay?.getConnectionCount() ?? 0);
  const webRtc = trackWebRtcRoutes(() => { void connectionChangeHandler?.(count()); });
  const tryRelay = () => {
    if (!stopped && joining && relay && !relayStarted && !count()) {
      relayStarted = true;
      relay.joinRoom(joining);
    }
  };
  const scheduleFallback = () => {
    if (!relay || relayStarted || !joining || stopped || count()) return;
    window.clearTimeout(fallbackTimer);
    fallbackTimer = window.setTimeout(tryRelay, FALLBACK_DELAY_MS);
  };

  // A host can serve both transports simultaneously. A player has exactly one
  // winner: stop the other handshake (including its retries), not the adapter.
  const handshake = (route: 'direct' | 'relay', Peer: P2PPeerConstructor): ReturnType<typeof createP2PHandshakeSync> => createP2PHandshakeSync({
    ...options, Peer,
    directHeartbeat: route === 'direct',
    invitation: { access: options.relay, route },
    reconnectMaxDelayMs: route === 'relay' ? 60_000 : undefined,
    onHostReadyChange: value => {
      ready[route] = value;
      options.onHostReadyChange?.(ready.direct || ready.relay);
    },
    onClientFailure: route === 'direct' ? tryRelay : undefined,
    onMessage: (message, connection) => receiver?.(message, connection),
    onConnectionOpen: (connection) => {
      if (route === 'direct') webRtc.add(connection);
      if (joining) {
        activeRoute = route;
        window.clearTimeout(fallbackTimer);
        if (route === 'direct') {
          relay?.stop();
          relayStarted = false;
        } else direct.stop();
      }
      return connectionOpenHandler?.();
    },
    onConnectionChange: () => connectionChangeHandler?.(count()),
    onConnectionClose: (connection) => {
      if (route === 'direct') webRtc.remove(connection);
      if (joining && !stopped && activeRoute === route) {
        activeRoute = undefined;
        if (route === 'direct') scheduleFallback();
        else if (!direct.getConnectionCount()) startDirect(joining);
      }
      return connectionCloseHandler?.(connection);
    },
  });
  const direct = handshake('direct', options.Peer);
  const relay = endpoint ? handshake('relay', createRelayPeer(endpoint, options.relay, () => ownsRoom?.() ?? true)) : undefined;
  const startDirect = (roomId: string) => {
    try { return direct.joinRoom(roomId); }
    catch (error) {
      if (!relay) throw error;
      tryRelay();
    }
  };
  return {
    localRelay: options.relay,
    getRoutes: () => ({
      ...webRtc.counts(direct.getConnectionCount()), relay: relay?.getConnectionCount() ?? 0,
      directReady: ready.direct, relayReady: ready.relay, relayEnabled: !!relay,
    }),
    setHostGuard: guard => { ownsRoom = guard; },
    startHost(roomId) {
      if (stopped) return;
      // Standby registers only a route. No score data flows without a participant.
      relay?.startHost(roomId);
      try { return direct.startHost(roomId); }
      catch (error) { if (!relay) throw error; }
    },
    joinRoom(roomId) {
      if (stopped) return;
      joining = roomId;
      scheduleFallback();
      return startDirect(roomId);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      ready.direct = ready.relay = false;
      webRtc.clear();
      window.clearTimeout(fallbackTimer);
      receiver = undefined;
      connectionOpenHandler = undefined;
      connectionChangeHandler = undefined;
      connectionCloseHandler = undefined;
      try {
        options.adapter.stop?.();
      } finally {
        direct.stop();
        relay?.stop();
      }
    },
    sendToHost: message => direct.sendToHost(message) || !!relay?.sendToHost(message),
    sendToConnection: (connection, message) => direct.sendToConnection(connection as P2PDataConnection, message)
      || !!relay?.sendToConnection(connection as P2PDataConnection, message),
    closeConnection: connection => direct.closeConnection(connection as P2PDataConnection)
      || !!relay?.closeConnection(connection as P2PDataConnection),
    async broadcastLocalChanges(item) {
      await Promise.all([direct.broadcastLocalChanges(item), relay?.broadcastLocalChanges(item)]);
    },
    broadcastMessage(message, exceptConnection) {
      const except = exceptConnection as P2PDataConnection | undefined;
      const sent = direct.broadcast(message, except);
      return !!relay?.broadcast(message, except) || sent;
    },
    setMessageReceiver: (nextReceiver) => { if (!stopped) receiver = nextReceiver; },
    setConnectionOpenHandler: (nextHandler) => { if (!stopped) connectionOpenHandler = nextHandler; },
    setConnectionChangeHandler: (nextHandler) => {
      if (stopped) return;
      connectionChangeHandler = nextHandler;
      // A QR join can attach the room runtime after the transport is already
      // open. Synchronize the current count so the handoff does not lose the
      // first connection state transition.
      nextHandler?.(count());
    },
    setConnectionCloseHandler: (nextHandler) => { if (!stopped) connectionCloseHandler = nextHandler; },
    getConnectionCount: count,
  };
};
