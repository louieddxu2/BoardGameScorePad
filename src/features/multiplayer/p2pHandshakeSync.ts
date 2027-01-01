import { ScoreStateSyncAdapter, SyncItem } from './scoreStateSyncAdapter';
import { createInvitationCheck, type Invitation } from './invitationCheck';

export interface P2PDataConnection {
  peer?: string;
  peerConnection?: RTCPeerConnection;
  open: boolean;
  send(data: unknown): void;
  close(): void;
  on(event: 'open' | 'close' | 'error' | 'data', handler: (value?: unknown) => void): void;
}

export interface P2PPeer {
  destroyed?: boolean;
  disconnected?: boolean;
  reconnect?(): void;
  connect(peerId: string): P2PDataConnection;
  destroy(): void;
  on(event: 'open' | 'connection' | 'error' | 'disconnected' | 'close', handler: (value?: unknown) => void): void;
}

export interface P2PLifecycleTarget {
  visibilityState?: string;
  addEventListener?(event: 'visibilitychange', handler: () => void): void;
  removeEventListener?(event: 'visibilitychange', handler: () => void): void;
}

export type P2PPeerConstructor = new (id?: string, options?: unknown) => P2PPeer;

export interface P2PHandshakeSync {
  startHost(roomId: string): P2PPeer;
  joinRoom(roomId: string): P2PPeer;
  stop(): void;
  setupConnection(connection: P2PDataConnection): void;
  closeConnection(connection: P2PDataConnection): boolean;
  broadcastLocalChanges(item?: SyncItem): Promise<void>;
  broadcast(message: unknown, exceptConnection?: P2PDataConnection): boolean;
  sendToHost(message: unknown): boolean;
  sendToConnection(connection: P2PDataConnection, message: unknown): boolean;
  getConnectionCount(): number;
}

type IncomingTransfer = {
  chunks: BlobPart[];
  total: number;
  metadata: { id: string; version: number; meta?: Record<string, unknown> };
  timeoutId: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

const peerErrorType = (error: unknown) => isRecord(error) && typeof error.type === 'string' ? error.type : '';
const negotiationErrors = new Set(['webrtc', 'peer-unavailable']);
// After registration PeerJS disconnects only its socket on these errors. Even
// the previous ID can still be occupied while the server notices the loss.
const signalingErrors = new Set(['network', 'disconnected', 'socket-error', 'socket-closed', 'server-error', 'unavailable-id']);

const asBinaryChunk = (value: unknown): BlobPart | null => {
  if (value instanceof ArrayBuffer) return value;
  // PeerJS rejoins large packets as byte views. Preserve the view's exact
  // byte range without copying or including its surrounding backing buffer.
  if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
};

/**
 * Metadata-first P2P handshake with the reconnect lifecycle from
 * architecture-kits/p2p-handshake 0.2.0. ScorePad-specific domain messages
 * and connection callbacks remain available alongside the generic protocol.
 */
export const createP2PHandshakeSync = (options: {
  Peer: P2PPeerConstructor;
  adapter: ScoreStateSyncAdapter;
  invitation?: Invitation;
  peerOptions?: unknown;
  chunkSize?: number;
  incomingTtlMs?: number;
  forceInitialSync?: boolean;
  autoReconnect?: boolean;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  connectionOpenTimeoutMs?: number;
  bindVisibility?: boolean;
  lifecycleTarget?: P2PLifecycleTarget | null;
  onMessage?: (message: unknown, connection: P2PDataConnection) => void | Promise<void>;
  onConnectionOpen?: (connection: P2PDataConnection) => void | Promise<void>;
  onHostReadyChange?: (ready: boolean) => void;
  onClientFailure?: () => void;
  onConnectionClose?: (connection: P2PDataConnection) => void | Promise<void>;
  onConnectionChange?: (connectionCount: number) => void | Promise<void>;
  logger?: (message: string, level?: 'info' | 'error') => void;
}): P2PHandshakeSync => {
  const chunkSize = options.chunkSize ?? 16 * 1024;
  const incomingTtlMs = options.incomingTtlMs ?? 60_000;
  const autoReconnect = options.autoReconnect ?? true;
  const reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 1_000;
  const reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 15_000;
  const connectionOpenTimeoutMs = options.connectionOpenTimeoutMs ?? 10_000;
  const lifecycleTarget = options.lifecycleTarget ?? (typeof document !== 'undefined' ? document : null);
  const connections = new Set<P2PDataConnection>();
  const connectionCleanups = new Map<P2PDataConnection, () => void>();
  const incoming = new Map<string, IncomingTransfer>();
  const broadcastedVersions = new Map<string, number>();

  let peer: P2PPeer | null = null;
  let hostConnection: P2PDataConnection | null = null;
  let desiredMode: 'host' | 'client' | null = null;
  let desiredRoomId: string | null = null;
  let reconnectTimer: number | null = null;
  let reconnectAttempt = 0;
  let lastWake = -Infinity;
  let lastPeerAttempt = -Infinity;
  let retryOnWake: (() => void) | undefined;
  let forceInitialSync = options.forceInitialSync === true;
  let stopping = false;
  let transportGeneration = 0;
  let disposing = false;
  let visibilityBound = false;

  const log = (message: string, level: 'info' | 'error' = 'info') => options.logger?.(message, level);
  const keyFor = (connection: P2PDataConnection, id: string) => `${connection.peer ?? 'unknown'}:${id}`;

  const clearIncoming = (key: string) => {
    const transfer = incoming.get(key);
    if (!transfer) return;
    window.clearTimeout(transfer.timeoutId);
    incoming.delete(key);
  };

  const clearAllIncoming = () => {
    for (const key of Array.from(incoming.keys())) clearIncoming(key);
  };

  const send = (connection: P2PDataConnection, message: unknown) => {
    if (stopping || !connections.has(connection) || !connection.open) return false;
    try {
      connection.send(message);
      return true;
    } catch (error) {
      log(`Send failed: ${String(error)}`, 'error');
      return false;
    }
  };

  const itemSendQueues = new Map<P2PDataConnection, Promise<void>>();
  const transferItem = async (connection: P2PDataConnection, item: SyncItem): Promise<boolean> => {
    if (stopping || !connections.has(connection) || !connection.open) return false;
    const buffer = await item.payload.arrayBuffer();
    const total = Math.max(1, Math.ceil(buffer.byteLength / chunkSize));
    if (!send(connection, {
      type: 'ITEM_START',
      itemId: item.id,
      totalChunks: total,
      metadata: { id: item.id, version: item.version, meta: item.meta ?? {} },
    })) return false;

    for (let index = 0; index < total; index += 1) {
      const sent = send(connection, {
        type: 'ITEM_CHUNK',
        itemId: item.id,
        index,
        chunk: buffer.slice(index * chunkSize, Math.min(buffer.byteLength, (index + 1) * chunkSize)),
      });
      if (!sent) return false;
      if (index % 5 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
    }
    return true;
  };

  const sendItem = (connection: P2PDataConnection, item: SyncItem): Promise<boolean> => {
    if (stopping || !connections.has(connection)) return Promise.resolve(false);
    // Initial/reconnect handshakes and automatic publishing share the same item
    // ID. Never interleave their chunks on a peer; score messages stay immediate.
    const task = (itemSendQueues.get(connection) ?? Promise.resolve()).then(() => transferItem(connection, item));
    const idle = task.then(() => undefined, () => undefined);
    itemSendQueues.set(connection, idle);
    void idle.then(() => { if (itemSendQueues.get(connection) === idle) itemSendQueues.delete(connection); });
    return task;
  };

  const requestMissing = async (connection: P2PDataConnection, remote: Array<{ id: string; version: number }>) => {
    const local = await options.adapter.listMetas();
    if (stopping || !connections.has(connection)) return;
    const localVersions = new Map(local.map((meta) => [meta.id, meta.version]));
    const shouldForce = forceInitialSync;
    forceInitialSync = false;
    const ids = remote.filter((meta) => (shouldForce ? -1 : (localVersions.get(meta.id) ?? -1)) < meta.version).map((meta) => meta.id);
    if (ids.length) send(connection, { type: 'REQUEST_ITEMS', ids });
  };

  const sendHello = async (connection: P2PDataConnection) => {
    const metas = await options.adapter.listMetas();
    send(connection, { type: 'HELLO', scope: options.adapter.getScope(), metas });
  };

  const clearReconnectTimer = () => {
    if (reconnectTimer === null) return;
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  };

  const getOpenConnectionCount = () => Array.from(connections).filter((connection) => connection.open).length;

  const scheduleReconnect = (reason: string, retry: () => void) => {
    if (stopping || disposing || !autoReconnect || reconnectTimer !== null) return;
    const delay = Math.min(reconnectBaseDelayMs * (2 ** reconnectAttempt), reconnectMaxDelayMs);
    reconnectAttempt += 1;
    log(`Reconnect scheduled in ${delay}ms (${reason})`);
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (!stopping) retry();
    }, delay);
  };

  const retryPeer = () => {
    if (!desiredMode || !desiredRoomId || getOpenConnectionCount()) return;
    try { createPeer(desiredMode, desiredRoomId); }
    catch (error) {
      log(`Retry failed: ${String(error)}`, 'error');
      scheduleReconnect('peer-error', retryPeer);
      if (desiredMode === 'client') options.onClientFailure?.();
    }
  };

  const disposeTransport = () => {
    disposing = true;
    transportGeneration += 1;
    const oldPeer = peer;
    peer = null;
    hostConnection = null;
    // Include connections which are still proving their invitation.
    const oldConnections = Array.from(connectionCleanups.keys());
    connections.clear();
    clearAllIncoming();
    itemSendQueues.clear();
    try {
      oldPeer?.destroy();
    } catch (error) {
      log(`Failed to destroy peer: ${String(error)}`, 'error');
    }
    for (const connection of oldConnections) {
      connectionCleanups.get(connection)?.();
      try {
        connection.close();
      } catch (error) {
        log(`Failed to close connection: ${String(error)}`, 'error');
      }
    }
    disposing = false;
  };

  const createPeer = (mode: 'host' | 'client', roomId: string): P2PPeer => {
    disposeTransport();
    lastPeerAttempt = Date.now();
    retryOnWake = retryPeer;
    return mode === 'host' ? createHostPeer(roomId) : createClientPeer(roomId);
  };

  const createHostPeer = (roomId: string): P2PPeer => {
    const nextPeer = new options.Peer(roomId, options.peerOptions);
    peer = nextPeer;
    let hasRegistered = false;
    const hostFailed = (error: unknown) => {
      if (peer !== nextPeer) return;
      log(`Peer error: ${String(error)}`, 'error');
      clearReconnectTimer();
      options.onHostReadyChange?.(false);
      disposeTransport();
      retryOnWake = peerErrorType(error) === 'host-replaced' ? undefined : retryPeer;
      if (retryOnWake) scheduleReconnect('host-error', retryOnWake);
    };
    const signalingLost = () => {
      if (peer !== nextPeer || reconnectTimer !== null) return;
      if (!hasRegistered || nextPeer.destroyed || !nextPeer.reconnect) return hostFailed('Host disconnected');
      options.onHostReadyChange?.(false);
      // The network error precedes the disconnected event. Wait for PeerJS
      // to finish disconnecting and coalesce both notifications into one retry.
      retryOnWake = () => {
        if (peer !== nextPeer) return;
        retryOnWake = undefined; // Wait for open or another failure on this peer.
        if (nextPeer.destroyed || !nextPeer.reconnect) return hostFailed('Host destroyed');
        try { nextPeer.reconnect(); }
        catch (error) {
          if (nextPeer.disconnected && !nextPeer.destroyed) signalingLost();
          else hostFailed(error);
        }
      };
      scheduleReconnect('signaling', retryOnWake);
    };
    nextPeer.on('disconnected', signalingLost);
    nextPeer.on('close', () => hostFailed('Host closed'));
    nextPeer.on('error', error => {
      if (peer !== nextPeer) return;
      const type = peerErrorType(error);
      if (!nextPeer.destroyed && negotiationErrors.has(type)) return;
      if (signalingErrors.has(type)) return signalingLost();
      hostFailed(error);
    });
    nextPeer.on('open', (openedId) => {
      if (peer !== nextPeer) return;
      if (openedId !== roomId) {
        hostFailed(`Host room id changed unexpectedly: ${String(openedId)}`);
        return;
      }
      hasRegistered = true;
      retryOnWake = undefined;
      clearReconnectTimer();
      reconnectAttempt = 0;
      options.onHostReadyChange?.(true);
    });
    nextPeer.on('connection', (connection) => {
      if (peer === nextPeer && isP2PConnection(connection)) setupConnection(connection);
    });
    return nextPeer;
  };

  const createClientPeer = (roomId: string): P2PPeer => {
    const nextPeer = new options.Peer(undefined, options.peerOptions);
    peer = nextPeer;
    nextPeer.on('open', () => {
      if (peer !== nextPeer || hostConnection || reconnectTimer !== null) return;
      try {
        const connection = nextPeer.connect(roomId);
        hostConnection = connection;
        setupConnection(connection);
      } catch (error) {
        log(`Join failed: ${String(error)}`, 'error');
        disposeTransport();
        scheduleReconnect('join-error', retryPeer);
        options.onClientFailure?.();
      }
    });
    const clientFailed = (error: unknown) => {
      if (peer !== nextPeer) return;
      const type = peerErrorType(error);
      // An open data channel (including one proving its invitation) needs
      // no signaling. Its own close/error/timeout drives the next join.
      if (hostConnection?.open && !nextPeer.destroyed && (signalingErrors.has(type) || negotiationErrors.has(type))) return;
      log(`Join error: ${String(error)}`, 'error');
      disposeTransport();
      scheduleReconnect('peer-error', retryPeer);
      options.onClientFailure?.();
    };
    nextPeer.on('error', clientFailed);
    nextPeer.on('close', () => clientFailed('Peer closed'));
    nextPeer.on('disconnected', () => clientFailed({ type: 'disconnected' }));
    return nextPeer;
  };

  const setupConnection = (connection: P2PDataConnection) => {
    if (stopping) { connection.close(); return; }
    let closed = false;
    let accepted = false;
    if (!options.invitation) connections.add(connection);
    let openTimeoutId: number | null = null;
    const clearOpenTimeout = () => {
      if (openTimeoutId === null) return;
      window.clearTimeout(openTimeoutId);
      openTimeoutId = null;
    };
    const accept = () => {
      if (closed || stopping || !connection.open || accepted) return;
      accepted = true;
      connections.add(connection);
      clearOpenTimeout();
      if (desiredMode === 'client') {
        reconnectAttempt = 0;
        clearReconnectTimer();
      }
      void sendHello(connection);
      void options.onConnectionOpen?.(connection);
      void options.onConnectionChange?.(getOpenConnectionCount());
    };
    // Only verified connections enter the collection used by broadcasts,
    // metadata exchange, message routing, connection counts and fallback.
    const check = options.invitation ? createInvitationCheck(options.invitation, desiredRoomId!, desiredMode === 'host', {
      send: message => connection.send(message),
      accept,
      reject: () => {
        try { connection.close(); } finally { cleanup(); }
      },
    }) : undefined;
    connection.on('open', () => {
      if (closed || stopping) return;
      if (check) check.start();
      else accept();
    });
    connection.on('data', (message: unknown) => {
      if (closed || stopping) return;
      if (!connections.has(connection)) {
        check?.receive(message);
        return;
      }
      void (async () => {
        if (closed || stopping || !connections.has(connection)) return;
        if (!isRecord(message) || typeof message.type !== 'string') {
          await options.onMessage?.(message, connection);
          return;
        }
        if (message.type === 'HELLO') {
          await requestMissing(connection, Array.isArray(message.metas) ? message.metas as Array<{ id: string; version: number }> : []);
          if (closed || stopping || !connections.has(connection)) return;
          send(connection, { type: 'MY_METAS', metas: await options.adapter.listMetas() });
          return;
        }
        if (message.type === 'MY_METAS') {
          await requestMissing(connection, Array.isArray(message.metas) ? message.metas as Array<{ id: string; version: number }> : []);
          return;
        }
        if (message.type === 'REQUEST_ITEMS') {
          for (const id of Array.isArray(message.ids) ? message.ids : []) {
            if (closed || stopping || !connections.has(connection)) return;
            if (typeof id !== 'string') continue;
            const item = await options.adapter.getItem(id);
            if (item) await sendItem(connection, item);
          }
          return;
        }
        const totalChunks = message.type === 'ITEM_START' && typeof message.totalChunks === 'number' ? message.totalChunks : null;
        if (message.type === 'ITEM_START' && typeof message.itemId === 'string' && totalChunks !== null && Number.isInteger(totalChunks) && totalChunks > 0 && isRecord(message.metadata)) {
          const key = keyFor(connection, message.itemId);
          clearIncoming(key);
          incoming.set(key, {
            chunks: new Array<BlobPart>(totalChunks),
            total: totalChunks,
            metadata: message.metadata as IncomingTransfer['metadata'],
            timeoutId: window.setTimeout(() => {
              clearIncoming(key);
              log(`Timed out receiving ${message.itemId}`, 'error');
            }, incomingTtlMs),
          });
          return;
        }
        const chunkIndex = message.type === 'ITEM_CHUNK' && typeof message.index === 'number' ? message.index : null;
        const chunk = message.type === 'ITEM_CHUNK' ? asBinaryChunk(message.chunk) : null;
        if (message.type === 'ITEM_CHUNK' && typeof message.itemId === 'string' && chunkIndex !== null && Number.isInteger(chunkIndex) && chunk !== null) {
          const key = keyFor(connection, message.itemId);
          const state = incoming.get(key);
          if (!state || chunkIndex < 0 || chunkIndex >= state.total || state.chunks[chunkIndex]) return;
          state.chunks[chunkIndex] = chunk;
          if (state.chunks.filter(Boolean).length === state.total) {
            clearIncoming(key);
            await options.adapter.upsertRemoteItem({
              id: state.metadata.id,
              version: state.metadata.version,
              meta: state.metadata.meta,
              payload: new Blob(state.chunks),
            });
          }
          return;
        }
        await options.onMessage?.(message, connection);
      })().catch((error) => log(`Message handling failed: ${String(error)}`, 'error'));
    });
    const cleanup = () => {
      if (closed) return;
      closed = true;
      check?.cancel();
      connectionCleanups.delete(connection);
      clearOpenTimeout();
      for (const key of Array.from(incoming.keys())) {
        if (key.startsWith(`${connection.peer ?? 'unknown'}:`)) clearIncoming(key);
      }
      connections.delete(connection);
      if (hostConnection === connection) hostConnection = null;
      if (!stopping && (accepted || !check)) {
        void options.onConnectionClose?.(connection);
        void options.onConnectionChange?.(getOpenConnectionCount());
      }
      if (!disposing && !stopping && desiredMode === 'client' && getOpenConnectionCount() === 0) {
        scheduleReconnect('connection-closed', retryPeer);
        if (check && !accepted) options.onClientFailure?.();
      }
    };
    connectionCleanups.set(connection, cleanup);
    connection.on('close', cleanup);
    connection.on('error', cleanup);
    openTimeoutId = window.setTimeout(() => {
      if (closed || (options.invitation ? accepted : connection.open)) return;
      log(`Connection to ${connection.peer ?? 'unknown'} did not open in time`, 'error');
      try {
        connection.close();
      } catch (error) {
        log(`Failed to close unopened connection: ${String(error)}`, 'error');
      }
      cleanup();
    }, connectionOpenTimeoutMs);
  };

  const resume = () => {
    if (!retryOnWake || !autoReconnect || stopping || disposing || hostConnection?.open) return;
    // A throttled timer can run just before visibilitychange and online.
    // Coalesce a fresh attempt, but interrupt its backoff if it already failed.
    const now = Date.now();
    if (now - lastWake < 1_000 || (peer && reconnectTimer === null && now - lastPeerAttempt < 1_000)) return;
    lastWake = now;
    clearReconnectTimer();
    reconnectAttempt = 0;
    retryOnWake();
  };
  const handleVisibilityChange = () => {
    if (lifecycleTarget?.visibilityState === 'visible') resume();
  };

  const ensureVisibilityBinding = () => {
    if (visibilityBound || options.bindVisibility === false || !lifecycleTarget?.addEventListener) return;
    lifecycleTarget.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', resume);
    visibilityBound = true;
  };

  const isP2PConnection = (value: unknown): value is P2PDataConnection => isRecord(value) && typeof value.on === 'function' && typeof value.close === 'function' && typeof value.send === 'function';

  const start = (mode: 'host' | 'client', roomId: string) => {
    stopping = false;
    desiredMode = mode;
    desiredRoomId = roomId;
    lastWake = -Infinity;
    reconnectAttempt = 0;
    clearReconnectTimer();
    ensureVisibilityBinding();
    return createPeer(mode, roomId);
  };

  return {
    startHost: roomId => start('host', roomId),
    joinRoom: roomId => start('client', roomId),
    stop() {
      stopping = true;
      desiredMode = null;
      desiredRoomId = null;
      retryOnWake = undefined;
      clearReconnectTimer();
      if (visibilityBound && lifecycleTarget?.removeEventListener) lifecycleTarget.removeEventListener('visibilitychange', handleVisibilityChange);
      if (visibilityBound) window.removeEventListener('online', resume);
      visibilityBound = false;
      disposeTransport();
      broadcastedVersions.clear();
    },
    setupConnection,
    closeConnection(connection) {
      const cleanup = connectionCleanups.get(connection);
      if (!cleanup) return false;
      try {
        connection.close();
      } catch (error) {
        log(`Failed to close connection: ${String(error)}`, 'error');
      } finally {
        cleanup();
      }
      return true;
    },
    async broadcastLocalChanges(frozenItem) {
      if (stopping) return;
      const generation = transportGeneration;
      const metas = frozenItem ? [{ id: frozenItem.id, version: frozenItem.version }] : await options.adapter.listMetas();
      let failed = false;
      for (const meta of metas) {
        if (stopping || generation !== transportGeneration) return;
        if ((broadcastedVersions.get(meta.id) ?? 0) >= meta.version) continue;
        const item = frozenItem ?? await options.adapter.getItem(meta.id);
        if (stopping || generation !== transportGeneration) return;
        if (!item) continue;
        let sentToAll = true;
        for (const connection of connections) {
          if (stopping || generation !== transportGeneration) return;
          if (!connection.open) continue;
          try {
            sentToAll = (await sendItem(connection, item)) && sentToAll;
          } catch (error) {
            sentToAll = false;
            log(`Broadcast failed for ${item.id}: ${String(error)}`, 'error');
          }
        }
        if (stopping || generation !== transportGeneration) return;
        if (sentToAll) broadcastedVersions.set(item.id, item.version);
        else failed = true;
      }
      if (failed) throw new Error('score_state_broadcast_failed');
    },
    broadcast(message, exceptConnection) {
      let sent = false;
      for (const connection of connections) {
        if (connection === exceptConnection) continue;
        sent = send(connection, message) || sent;
      }
      return sent;
    },
    sendToHost(message) {
      return hostConnection ? send(hostConnection, message) : false;
    },
    sendToConnection: send,
    getConnectionCount: getOpenConnectionCount,
  };
};
