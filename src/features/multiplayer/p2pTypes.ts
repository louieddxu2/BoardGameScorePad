import type { SyncItem } from './scoreStateSyncAdapter';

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
  disconnect?(): void;
  reconnect?(): void;
  connect(peerId: string, options?: { reliable: boolean }): P2PDataConnection;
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
