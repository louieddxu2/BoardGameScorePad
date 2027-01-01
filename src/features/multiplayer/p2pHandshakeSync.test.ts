import { afterEach, describe, expect, it, vi } from 'vitest';
import Peer, { util } from 'peerjs';
import { createInvitationCheck } from './invitationCheck';
import { installRoomCrypto, testInvitation } from '../../test/roomInvitationFixture';
import { P2PDataConnection, P2PPeer, createP2PHandshakeSync } from './p2pHandshakeSync';
import { createMultiplayerP2PRuntimeTransport } from './multiplayerP2PRuntimeTransport';
import { readSyncItemPayload, SyncItem } from './scoreStateSyncAdapter';

class FakeConnection implements P2PDataConnection {
  open = false;
  sent: unknown[] = [];
  private readonly handlers = new Map<string, (value?: unknown) => void>();

  constructor(public readonly peer?: string) {}

  on(event: 'open' | 'close' | 'error' | 'data', handler: (value?: unknown) => void) {
    this.handlers.set(event, handler);
  }

  emit(event: 'open' | 'close' | 'error' | 'data', value?: unknown) {
    this.handlers.get(event)?.(value);
  }

  send(data: unknown) {
    this.sent.push(data);
  }

  close() {
    this.open = false;
    this.emit('close');
  }
}

class FakePeer implements P2PPeer {
  static instances: FakePeer[] = [];
  destroyed = false;
  disconnected = false;
  reconnect = vi.fn(() => { this.disconnected = false; });
  connections: FakeConnection[] = [];
  private readonly handlers = new Map<string, (value?: unknown) => void>();

  constructor(public readonly id?: string) {
    FakePeer.instances.push(this);
  }

  on(event: 'open' | 'connection' | 'error' | 'disconnected' | 'close', handler: (value?: unknown) => void) {
    this.handlers.set(event, handler);
  }

  emit(event: 'open' | 'connection' | 'error' | 'disconnected' | 'close', value?: unknown) {
    this.handlers.get(event)?.(value);
  }

  loseSignaling(type = 'network') {
    // PeerJS emits the error before disconnect() changes its state.
    this.emit('error', { type });
    this.disconnected = true;
    this.emit('disconnected', this.id);
  }

  connect(peerId: string) {
    const connection = new FakeConnection(peerId);
    this.connections.push(connection);
    return connection;
  }

  destroy() {
    this.destroyed = true;
  }
}

const createAdapter = () => ({
  getScope: () => ({ sessionStart: 0, roomKey: 'room-1' }),
  listMetas: async () => [],
  getItem: async () => null,
  upsertRemoteItem: async () => undefined,
});

const openClientConnection = async (peer: FakePeer) => {
  peer.emit('open');
  const connection = peer.connections[0];
  connection.open = true;
  connection.emit('open');
  await Promise.resolve();
  return connection;
};

describe('createP2PHandshakeSync reconnect lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    FakePeer.instances = [];
  });

  const openHost = () => {
    vi.useFakeTimers();
    const lifecycleTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const onHostReadyChange = vi.fn();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter(), onHostReadyChange, lifecycleTarget });
    sync.startHost('room-1');
    const peer = FakePeer.instances[0];
    peer.emit('open', 'room-1');
    const join = (id: string) => {
      const link = new FakeConnection(id);
      peer.emit('connection', link);
      link.open = true;
      link.emit('open');
      return link;
    };
    const links = ['a', 'b', 'c'].map(join);
    return { sync, peer, onHostReadyChange, links, join, lifecycleTarget };
  };

  it('requests ordered PeerJS delivery for invitations and scores', () => {
    const connect = vi.spyOn(FakePeer.prototype, 'connect');
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter() });
    try {
      sync.joinRoom('room-1');
      FakePeer.instances[0].emit('open');
      expect(connect).toHaveBeenCalledWith('room-1', { reliable: true });
    } finally { sync.stop(); }
  });

  it('recovers silent re-registration on timeout and wake without destroying live channels', async () => {
    const { sync, peer, lifecycleTarget, onHostReadyChange } = openHost();
    const disconnect = vi.fn(() => { peer.disconnected = true; peer.emit('disconnected'); });
    Object.assign(peer, { disconnect });
    try {
      peer.loseSignaling();
      await vi.advanceTimersByTimeAsync(1_000 + 10_000);
      expect(disconnect).toHaveBeenCalledOnce();
      expect(peer.reconnect).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(2_000);
      lifecycleTarget.dispatchEvent(new Event('visibilitychange'));
      expect(peer.reconnect).toHaveBeenCalledTimes(3);
      peer.emit('open', 'room-1');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(onHostReadyChange).toHaveBeenLastCalledWith(true);
      expect(peer.reconnect).toHaveBeenCalledTimes(3);
      expect(sync.getConnectionCount()).toBe(3);
      expect(peer.destroyed).toBe(false);
    } finally { sync.stop(); }
  });

  it('probes on wake, handles ICE failure immediately and removes only silent direct peers', async () => {
    vi.useFakeTimers();
    const lifecycleTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter(), directHeartbeat: true, lifecycleTarget });
    try {
      sync.startHost('room-1');
      const peer = FakePeer.instances[0];
      peer.emit('open', 'room-1');
      const [silent, healthy, failed] = ['silent', 'healthy', 'ice-failed'].map(id => {
        const link = new FakeConnection(id);
        peer.emit('connection', link);
        link.open = true;
        link.emit('open');
        return link;
      });
      vi.spyOn(healthy, 'send').mockImplementation((m: any) => {
        if (m.type === 'direct:ping') healthy.emit('data', { type: 'direct:pong', id: m.id });
      });
      lifecycleTarget.dispatchEvent(new Event('visibilitychange'));
      expect(silent.sent).toContainEqual(expect.objectContaining({ type: 'direct:ping' }));
      failed.emit('error', { type: 'negotiation-failed' });
      expect(sync.getConnectionCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(silent.open).toBe(false);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(healthy.open).toBe(true);
      expect(sync.getConnectionCount()).toBe(1);
    } finally { sync.stop(); }
  });

  it('rejoins a half-open direct channel on a bounded timer and tolerates delayed pong', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter(), directHeartbeat: true });
    try {
      sync.joinRoom('room-1');
      const link = await openClientConnection(FakePeer.instances[0]);
      await vi.advanceTimersByTimeAsync(35_000);
      expect(link.open).toBe(true);
      const ping = link.sent.find((m: any) => m.type === 'direct:ping') as any;
      expect(ping).toBeDefined();
      link.emit('data', { type: 'direct:pong', id: ping.id });
      await vi.advanceTimersByTimeAsync(45_000);
      expect(link.open).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(FakePeer.instances).toHaveLength(2);
    } finally { sync.stop(); }
  });

  it('allows a response when waking just before the original deadline', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter(), directHeartbeat: true });
    try {
      sync.joinRoom('room-1');
      const link = await openClientConnection(FakePeer.instances[0]);
      await vi.advanceTimersByTimeAsync(44_999);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(link.open).toBe(true);
      const ping = link.sent[link.sent.length - 1] as { id: number };
      link.emit('data', { type: 'direct:pong', id: ping.id });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(link.open).toBe(true);
    } finally { sync.stop(); }
  });

  it('gives a suspended peer one fresh deadline, without extending it on repeated wake', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter(), directHeartbeat: true });
    try {
      sync.joinRoom('room-1');
      const link = await openClientConnection(FakePeer.instances[0]);
      await vi.advanceTimersByTimeAsync(15_000);
      vi.setSystemTime(Date.now() + 90_000);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(29_999);
      expect(link.open).toBe(true);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(1);
      expect(link.open).toBe(false);
    } finally { sync.stop(); }
  });

  it('recovers the original ID through the installed PeerJS socket lifecycle', async () => {
    vi.useFakeTimers();
    const sockets: SignalingSocket[] = [];
    class SignalingSocket {
      onmessage?: (event: { data: string }) => void;
      onclose?: () => void;
      constructor(readonly url: string) { sockets.push(this); }
      confirm() { this.onmessage?.({ data: JSON.stringify({ type: 'OPEN' }) }); }
      close() { this.onclose?.(); }
    }
    vi.stubGlobal('WebSocket', SignalingSocket);
    const supported = util.supports.data;
    const onHostReadyChange = vi.fn();
    const sync = createP2PHandshakeSync({ Peer, adapter: createAdapter(), onHostReadyChange });
    try {
      util.supports.data = true;
      const host = sync.startHost('room-1');
      sockets[0].confirm();
      sockets[0].close();
      expect(host.destroyed).toBe(false);
      expect(host.disconnected).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sockets).toHaveLength(2);
      expect(sockets[1].url).toBe(sockets[0].url);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sockets).toHaveLength(3);
      expect(sockets[2].url).toBe(sockets[0].url);
      sockets[2].confirm();
      expect(host.disconnected).toBe(false);
      expect(onHostReadyChange.mock.calls).toEqual([[true], [false], [true]]);
    } finally {
      sync.stop();
      util.supports.data = supported;
    }
  });

  it('re-registers the same host after signaling loss without dropping channels or cancelling retries on a late join', async () => {
    const { sync, peer, onHostReadyChange, links, join } = openHost();
    peer.loseSignaling();
    expect(onHostReadyChange).toHaveBeenLastCalledWith(false);
    expect(sync.getConnectionCount()).toBe(3);
    sync.broadcast('still live');
    for (const link of links) expect(link.sent).toContain('still live');
    join('in-flight');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(peer.reconnect).toHaveBeenCalledOnce();
    peer.loseSignaling('unavailable-id');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(peer.reconnect).toHaveBeenCalledTimes(2);
    peer.emit('open', 'room-1');
    expect(onHostReadyChange).toHaveBeenLastCalledWith(true);
    join('new');
    expect(sync.getConnectionCount()).toBe(5);
    expect(FakePeer.instances).toHaveLength(1);
    peer.loseSignaling();
    sync.stop();
    await vi.runAllTimersAsync();
    expect(peer.reconnect).toHaveBeenCalledTimes(2);
  });

  it.each(['visibilitychange', 'online'])('wakes a disconnected host on %s using the same peer and resets signaling backoff', async event => {
    const { sync, peer, links, lifecycleTarget, onHostReadyChange } = openHost();
    try {
      for (const delay of [1_000, 2_000, 4_000, 8_000, 15_000]) {
        peer.loseSignaling();
        await vi.advanceTimersByTimeAsync(delay);
      }
      peer.loseSignaling();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(peer.reconnect).toHaveBeenCalledTimes(5);
      (event === 'online' ? window : lifecycleTarget).dispatchEvent(new Event(event));
      expect(peer.reconnect).toHaveBeenCalledTimes(6);
      expect(onHostReadyChange).toHaveBeenLastCalledWith(false);
      peer.loseSignaling();
      lifecycleTarget.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(999);
      expect(peer.reconnect).toHaveBeenCalledTimes(6);
      await vi.advanceTimersByTimeAsync(1);
      expect(peer.reconnect).toHaveBeenCalledTimes(7);
      peer.emit('open', 'room-1');
      await vi.advanceTimersByTimeAsync(60_000);
      lifecycleTarget.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
      expect(peer.reconnect).toHaveBeenCalledTimes(7);
      expect(onHostReadyChange).toHaveBeenLastCalledWith(true);
      expect(FakePeer.instances).toHaveLength(1);
      expect(sync.getConnectionCount()).toBe(3);
      sync.broadcast('score');
      for (const link of links) expect(link.sent).toContain('score');
    } finally { sync.stop(); }
  });

  it('interrupts the 60s host relay backoff once and never reclaims a replaced host', async () => {
    vi.useFakeTimers();
    const lifecycleTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const sync = createP2PHandshakeSync({
      Peer: FakePeer, adapter: createAdapter(), lifecycleTarget, reconnectMaxDelayMs: 60_000,
    });
    const latest = () => FakePeer.instances[FakePeer.instances.length - 1];
    const fail = () => latest().emit('error', new Error('relay_disconnected'));
    try {
      sync.startHost('room-1');
      for (let delay = 1_000; delay < 60_000; delay *= 2) {
        fail();
        await vi.advanceTimersByTimeAsync(delay);
      }
      fail();
      const before = FakePeer.instances.length;
      lifecycleTarget.dispatchEvent(new Event('visibilitychange'));
      expect(FakePeer.instances).toHaveLength(before + 1);
      expect(latest().id).toBe('room-1');
      fail();
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(999);
      expect(FakePeer.instances).toHaveLength(before + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakePeer.instances).toHaveLength(before + 2);
      latest().emit('open', 'room-1');
      await vi.advanceTimersByTimeAsync(2_000);
      window.dispatchEvent(new Event('online'));
      expect(FakePeer.instances).toHaveLength(before + 2);
      expect(latest().destroyed).toBe(false);
      latest().emit('error', { type: 'host-replaced' });
      await vi.advanceTimersByTimeAsync(2_000);
      window.dispatchEvent(new Event('online'));
      lifecycleTarget.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(FakePeer.instances).toHaveLength(before + 2);
    } finally { sync.stop(); }
  });

  it('restarts stalled initial host registration but leaves a fresh attempt alone', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter() });
    try {
      const first = sync.startHost('room-1');
      window.dispatchEvent(new Event('online'));
      expect(first.destroyed).toBe(false);
      await vi.advanceTimersByTimeAsync(1_001);
      window.dispatchEvent(new Event('online'));
      expect(first.destroyed).toBe(false);
      await vi.advanceTimersByTimeAsync(8_999);
      window.dispatchEvent(new Event('online'));
      expect(first.destroyed).toBe(true);
      expect(FakePeer.instances).toHaveLength(2);
    } finally { sync.stop(); }
  });

  it('isolates a WebRTC negotiation error to the connection that actually fails', async () => {
    const { sync, peer, onHostReadyChange, links } = openHost();
    peer.emit('error', { type: 'webrtc' });
    expect(sync.getConnectionCount()).toBe(3);
    links[0].close();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sync.getConnectionCount()).toBe(2);
    expect(onHostReadyChange.mock.calls).toEqual([[true]]);
    expect(peer.reconnect).not.toHaveBeenCalled();
    expect(FakePeer.instances).toHaveLength(1);
    sync.stop();
  });

  it('backs off when reconnect throws while the host is still disconnected', async () => {
    const { sync, peer } = openHost();
    peer.reconnect.mockImplementationOnce(() => { throw new Error('still offline'); });
    peer.disconnected = true;
    peer.emit('disconnected');
    await vi.advanceTimersByTimeAsync(2_999);
    expect(peer.reconnect).toHaveBeenCalledOnce();
    expect(sync.getConnectionCount()).toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(peer.reconnect).toHaveBeenCalledTimes(2);
    expect(FakePeer.instances).toHaveLength(1);
    sync.stop();
  });

  it('rebuilds a fatally failed host and ignores late events from the old peer', async () => {
    const { sync, peer, onHostReadyChange } = openHost();
    peer.loseSignaling();
    peer.emit('error', { type: 'invalid-key' });
    expect(peer.destroyed).toBe(true);
    expect(sync.getConnectionCount()).toBe(0);
    peer.emit('open', 'room-1');
    expect(onHostReadyChange).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(peer.reconnect).not.toHaveBeenCalled();
    expect(FakePeer.instances).toHaveLength(2);
    expect(FakePeer.instances[1].id).toBe('room-1');
    sync.stop();
  });

  it('keeps a connected player on the same path until its data channel closes', async () => {
    vi.useFakeTimers();
    const onClientFailure = vi.fn();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter(), onClientFailure });
    sync.joinRoom('room-1');
    const peer = FakePeer.instances[0];
    const link = await openClientConnection(peer);
    peer.loseSignaling();
    peer.emit('error', { type: 'webrtc' });
    peer.emit('open');
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sync.sendToHost('score')).toBe(true);
    expect(link.sent).toContain('score');
    expect(onClientFailure).not.toHaveBeenCalled();
    expect(peer.connections).toHaveLength(1);
    expect(FakePeer.instances).toHaveLength(1);
    link.close();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakePeer.instances).toHaveLength(2);
    sync.stop();
  });

  it('advertises only the confirmed room ID and invalidates it during host reconnects', async () => {
    vi.useFakeTimers();
    const onHostReadyChange = vi.fn();
    const transport = createMultiplayerP2PRuntimeTransport({ Peer: FakePeer, adapter: createAdapter(), relay: testInvitation, onHostReadyChange });
    transport.startHost?.('room-1');
    const original = FakePeer.instances[0];
    expect(onHostReadyChange).not.toHaveBeenCalled();
    original.emit('open', 'room-1');
    expect(onHostReadyChange).toHaveBeenLastCalledWith(true);
    original.emit('error', new Error('signaling lost'));
    expect(onHostReadyChange).toHaveBeenLastCalledWith(false);
    original.emit('open', 'room-1');
    await vi.advanceTimersByTimeAsync(1_000);
    FakePeer.instances[1].emit('open', 'wrong-id');
    expect(onHostReadyChange).toHaveBeenLastCalledWith(false);
    await vi.advanceTimersByTimeAsync(2_000);
    FakePeer.instances[2].emit('open', 'room-1');
    expect(onHostReadyChange).toHaveBeenLastCalledWith(true);
    transport.stop?.();
    onHostReadyChange.mockClear();
    FakePeer.instances[2].emit('open', 'room-1');
    expect(onHostReadyChange).not.toHaveBeenCalled();
  });

  it('receives large transfers after real PeerJS decoding turns internally reassembled chunks into byte views', async () => {
    const text = JSON.stringify({ name: 'Large board', inputs: 'x'.repeat(40_000) });
    const payload = Uint8Array.from(new TextEncoder().encode(text)).buffer;
    const item: SyncItem = { id: 'session-1', version: 2,
      payload: Object.assign(new Blob(), { arrayBuffer: async () => payload }) };
    let receivedText: string | undefined;
    const upsertRemoteItem = vi.fn(async (received: SyncItem) => {
      receivedText = await readSyncItemPayload(received.payload);
    });
    const sender = createP2PHandshakeSync({ Peer: FakePeer, adapter: createAdapter() });
    const receiver = createP2PHandshakeSync({ Peer: FakePeer, adapter: { ...createAdapter(), upsertRemoteItem } });
    const outgoing = new FakeConnection('player');
    const incoming = new FakeConnection('host');
    sender.setupConnection(outgoing);
    receiver.setupConnection(incoming);
    outgoing.open = true;
    incoming.open = true;
    try {
      await sender.broadcastLocalChanges(item);
      let byteViewChunks = 0;
      for (const packet of outgoing.sent) {
        const bytes = await util.pack(packet as Parameters<typeof util.pack>[0]);
        // PeerJS's binary connection rejoins packets above its 16,300-byte MTU
        // as Uint8Array, then passes that view to this same public unpacker.
        const wire = bytes.byteLength > 16_300 ? new Uint8Array(bytes) : bytes;
        const decoded = util.unpack(wire as ArrayBuffer) as unknown as { type: string; chunk?: unknown };
        if (decoded.type === 'ITEM_CHUNK' && decoded.chunk instanceof Uint8Array) {
          byteViewChunks++;
          if (byteViewChunks === 1) {
            // A view must not import unrelated bytes from its backing buffer.
            const padded = new Uint8Array(decoded.chunk.byteLength + 4).fill(255);
            padded.set(decoded.chunk, 2);
            decoded.chunk = padded.subarray(2, -2);
          }
        }
        incoming.emit('data', decoded);
      }
      expect(byteViewChunks).toBe(2); // The last, smaller chunk stays ArrayBuffer.
      await vi.waitFor(() => expect(receivedText).toBeDefined(), { timeout: 500 });
      expect(receivedText === text, 'Every payload byte must survive both binary decoding paths').toBe(true);
      expect(upsertRemoteItem).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: item.id, version: item.version }));
    } finally {
      sender.stop();
      receiver.stop();
    }
  });

  it('reports a partial transfer failure and retries the same frozen revision without rereading the adapter', async () => {
    const adapter = { ...createAdapter(), getItem: vi.fn(async () => null) };
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter });
    sync.startHost('room-1');
    const failed = new FakeConnection('failed');
    const healthy = new FakeConnection('healthy');
    for (const connection of [failed, healthy]) {
      sync.setupConnection(connection);
      connection.open = true;
      connection.emit('open');
    }
    await Promise.resolve();
    const item: SyncItem = { id: 'session-1', version: 2, payload: Object.assign(new Blob(), { arrayBuffer: async () => new ArrayBuffer(1) }) };
    const send = vi.spyOn(failed, 'send').mockImplementationOnce(() => { throw new Error('channel failure'); });
    await expect(sync.broadcastLocalChanges(item)).rejects.toThrow('score_state_broadcast_failed');
    expect(healthy.sent).toContainEqual(expect.objectContaining({ type: 'ITEM_CHUNK' }));
    await sync.broadcastLocalChanges(item);
    expect(failed.sent).toContainEqual(expect.objectContaining({ type: 'ITEM_CHUNK' }));
    const sentCount = healthy.sent.length;
    await sync.broadcastLocalChanges(item);
    expect(healthy.sent).toHaveLength(sentCount);
    expect(adapter.getItem).not.toHaveBeenCalled();
    send.mockRestore();
    sync.stop();
  });

  it('finishes initial template chunks before an automatic transfer while allowing ordinary score messages', async () => {
    vi.useFakeTimers();
    const item = (version: number): SyncItem => ({ id: 'session-1', version,
      payload: Object.assign(new Blob(), { arrayBuffer: async () => new ArrayBuffer(12) }),
    });
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter: { ...createAdapter(), getItem: async () => item(1) }, chunkSize: 2 });
    sync.startHost('room-1');
    const connection = new FakeConnection('player');
    sync.setupConnection(connection);
    connection.open = true;
    connection.emit('open');
    await Promise.resolve();
    connection.sent.length = 0;
    connection.emit('data', { type: 'REQUEST_ITEMS', ids: ['session-1'] });
    await vi.advanceTimersByTimeAsync(0);
    const automatic = sync.broadcastLocalChanges(item(2));
    sync.broadcast({ type: 'session:snapshot', revision: 3 });
    expect(connection.sent).toContainEqual({ type: 'session:snapshot', revision: 3 });
    await vi.advanceTimersByTimeAsync(100);
    await automatic;
    const packets = connection.sent.filter(message => (message as { type: string }).type.startsWith('ITEM_')) as Array<{ type: string; index?: number; metadata?: { version: number } }>;
    expect(packets.map(packet => packet.type === 'ITEM_START' ? `start:${packet.metadata!.version}` : packet.index)).toEqual([
      'start:1', 0, 1, 2, 3, 4, 5, 'start:2', 0, 1, 2, 3, 4, 5,
    ]);
    sync.stop();
  });

  it('withholds the room, broadcasts and claims until the invitation has been verified', async () => {
    await installRoomCrypto();
    vi.useFakeTimers();
    const adapter = { ...createAdapter(), listMetas: vi.fn(async () => []), getItem: vi.fn(async () => null) };
    const transport = createMultiplayerP2PRuntimeTransport({ Peer: FakePeer, relay: testInvitation, adapter });
    const receive = vi.fn();
    transport.setMessageReceiver?.(receive);
    transport.startHost?.('room-1');
    for (const packet of [
      { type: 'HELLO', metas: [] },
      { type: 'REQUEST_ITEMS', ids: ['session'] },
      { type: 'room:claim', playerId: 'p1' },
      { type: 'invite:ready' },
      undefined,
    ]) {
      const pending = new FakeConnection('unverified');
      FakePeer.instances[0].emit('connection', pending);
      pending.open = true;
      pending.emit('open');
      expect(transport.getConnectionCount?.()).toBe(0);
      expect(transport.broadcastMessage?.({ type: 'session:snapshot' })).toBe(false);
      expect(transport.sendToConnection(pending, { type: 'session:snapshot' })).toBe(false);
      if (packet) pending.emit('data', packet);
      else await vi.advanceTimersByTimeAsync(10_000);
      expect(pending.open).toBe(false);
      expect(pending.sent).toEqual([{ type: 'invite:challenge', heartbeat: true, nonce: expect.any(String) }]);
      expect(JSON.stringify(pending.sent)).not.toContain(testInvitation.key);
    }
    expect(adapter.listMetas).not.toHaveBeenCalled();
    expect(adapter.getItem).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
    transport.stop?.();
  });

  it('forwards source exclusion through the runtime transport without changing ordinary broadcasts', async () => {
    const adapter = { ...createAdapter(), stop: vi.fn() };
    await installRoomCrypto();
    const transport = createMultiplayerP2PRuntimeTransport({ Peer: FakePeer, adapter, relay: testInvitation });
    transport.startHost?.('room-1');
    const source = new FakeConnection('source');
    const other = new FakeConnection('other');
    for (const connection of [source, other]) {
      const guest = createInvitationCheck({ access: testInvitation, route: 'direct' }, 'room-1', false, {
        send: data => connection.emit('data', data), accept: vi.fn(), reject: vi.fn(),
      });
      guest.start();
      FakePeer.instances[0].emit('connection', connection);
      connection.open = true;
      connection.emit('open');
      guest.receive(connection.sent.shift());
      await vi.waitFor(() => expect(connection.sent[0]).toMatchObject({ type: 'invite:host' }));
      guest.receive(connection.sent.shift());
      await vi.waitFor(() => expect(connection.sent[0]).toMatchObject({ type: 'HELLO' }));
    }
    source.sent.length = 0;
    other.sent.length = 0;
    const snapshot = { type: 'session:snapshot', revision: 2 };
    const acknowledgement = { type: 'score:patch-result', opId: 'op-1', accepted: true, snapshot };

    expect(transport.sendToConnection(source, acknowledgement)).toBe(true);
    expect(transport.broadcastMessage?.(snapshot, source)).toBe(true);
    expect(source.sent).toEqual([acknowledgement]);
    expect(other.sent).toEqual([snapshot]);

    const hostSnapshot = { ...snapshot, revision: 3 };
    expect(transport.broadcastMessage?.(hostSnapshot)).toBe(true);
    expect(source.sent).toEqual([acknowledgement, hostSnapshot]);
    expect(other.sent).toEqual([snapshot, hostSnapshot]);

    other.close();
    expect(transport.broadcastMessage?.(snapshot, source)).toBe(false);
    expect(source.sent).toEqual([acknowledgement, hostSnapshot]);
    transport.stop?.();
    expect(adapter.stop).toHaveBeenCalledOnce();
    const peerCount = FakePeer.instances.length;
    const lateHandler = vi.fn();
    transport.setConnectionChangeHandler?.(lateHandler);
    transport.joinRoom?.('room-1');
    transport.startHost?.('room-1');
    transport.stop?.();
    expect(lateHandler).not.toHaveBeenCalled();
    expect(FakePeer.instances).toHaveLength(peerCount);
    expect(adapter.stop).toHaveBeenCalledOnce();
  });

  it('reconnects a client, repeats HELLO, and preserves raw message routing', async () => {
    vi.useFakeTimers();
    const onMessage = vi.fn();
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter: createAdapter(),
      onMessage,
      reconnectBaseDelayMs: 1,
      reconnectMaxDelayMs: 1,
      bindVisibility: false,
    });

    sync.joinRoom('room-1');
    const firstConnection = await openClientConnection(FakePeer.instances[0]);
    expect(firstConnection.sent[0]).toEqual(expect.objectContaining({ type: 'HELLO' }));

    firstConnection.close();
    await vi.advanceTimersByTimeAsync(1);
    expect(FakePeer.instances).toHaveLength(2);

    const secondConnection = await openClientConnection(FakePeer.instances[1]);
    expect(secondConnection.sent[0]).toEqual(expect.objectContaining({ type: 'HELLO' }));
    secondConnection.emit('data', { type: 'MY_METAS', metas: [{ id: 'session-1', version: 2 }] });
    await Promise.resolve();
    expect(secondConnection.sent).toContainEqual({ type: 'REQUEST_ITEMS', ids: ['session-1'] });
    secondConnection.emit('data', { type: 'score:valuePatch', opId: 'patch-1' });
    await Promise.resolve();
    expect(onMessage).toHaveBeenCalledWith({ type: 'score:valuePatch', opId: 'patch-1' }, secondConnection);
    sync.stop();
  });

  it('requests the host snapshot on the first join even when local metadata has the same revision', async () => {
    const adapter = {
      ...createAdapter(),
      listMetas: async () => [{ id: 'session-1', version: 3 }],
    };
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter,
      forceInitialSync: true,
      bindVisibility: false,
    });

    sync.joinRoom('room-1');
    const connection = await openClientConnection(FakePeer.instances[0]);
    connection.emit('data', { type: 'MY_METAS', metas: [{ id: 'session-1', version: 3 }] });
    await Promise.resolve();

    expect(connection.sent).toContainEqual({ type: 'REQUEST_ITEMS', ids: ['session-1'] });
    const requestCount = connection.sent.filter((message) => (message as { type?: string }).type === 'REQUEST_ITEMS').length;
    connection.emit('data', { type: 'MY_METAS', metas: [{ id: 'session-1', version: 3 }] });
    await Promise.resolve();
    expect(connection.sent.filter((message) => (message as { type?: string }).type === 'REQUEST_ITEMS')).toHaveLength(requestCount);
    sync.stop();
  });

  it('cancels scheduled reconnect attempts after an explicit stop', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter: createAdapter(),
      reconnectBaseDelayMs: 1,
      reconnectMaxDelayMs: 1,
      bindVisibility: false,
    });

    sync.joinRoom('room-1');
    const connection = await openClientConnection(FakePeer.instances[0]);
    connection.close();
    sync.stop();
    await vi.advanceTimersByTimeAsync(10);
    expect(FakePeer.instances).toHaveLength(1);
  });

  it('ignores late data and open events even if closing the channel emits no close event', async () => {
    vi.useFakeTimers();
    const adapter = { ...createAdapter(), listMetas: vi.fn(async () => []), upsertRemoteItem: vi.fn() };
    const onMessage = vi.fn();
    const onConnectionOpen = vi.fn();
    const sync = createP2PHandshakeSync({ Peer: FakePeer, adapter, onMessage, onConnectionOpen });
    sync.joinRoom('room-1');
    const connection = await openClientConnection(FakePeer.instances[0]);
    vi.spyOn(connection, 'close').mockImplementation(() => {});
    sync.stop();
    adapter.listMetas.mockClear();
    onConnectionOpen.mockClear();
    const sentCount = connection.sent.length;
    connection.emit('open');
    connection.emit('data', { type: 'score:valuePatch', opId: 'late' });
    connection.emit('data', { type: 'HELLO', metas: [] });
    connection.emit('data', { type: 'ITEM_START', itemId: 'late', totalChunks: 1, metadata: { id: 'late', version: 1 } });
    connection.emit('data', { type: 'ITEM_CHUNK', itemId: 'late', index: 0, chunk: new ArrayBuffer(1) });
    await vi.runAllTimersAsync();
    expect(onMessage).not.toHaveBeenCalled();
    expect(onConnectionOpen).not.toHaveBeenCalled();
    expect(adapter.listMetas).not.toHaveBeenCalled();
    expect(adapter.upsertRemoteItem).not.toHaveBeenCalled();
    expect(connection.sent).toHaveLength(sentCount);
    expect(sync.sendToConnection(connection, { type: 'late' })).toBe(false);
    expect(FakePeer.instances).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes a specific connection and updates the connection count', async () => {
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter: createAdapter(),
      bindVisibility: false,
    });

    sync.joinRoom('room-1');
    const connection = await openClientConnection(FakePeer.instances[0]);
    expect(sync.getConnectionCount()).toBe(1);

    expect(sync.closeConnection(connection)).toBe(true);
    expect(sync.getConnectionCount()).toBe(0);
    expect(sync.closeConnection(connection)).toBe(false);
    sync.stop();
  });

  it('retries when a replacement data connection never opens', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter: createAdapter(),
      reconnectBaseDelayMs: 1,
      reconnectMaxDelayMs: 1,
      connectionOpenTimeoutMs: 5,
      bindVisibility: false,
    });

    sync.joinRoom('room-1');
    const firstConnection = await openClientConnection(FakePeer.instances[0]);
    firstConnection.close();
    await vi.advanceTimersByTimeAsync(1);

    const stalledPeer = FakePeer.instances[1];
    stalledPeer.emit('open');
    expect(sync.getConnectionCount()).toBe(0);
    expect(stalledPeer.connections).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakePeer.instances).toHaveLength(3);
    sync.stop();
  });

  it('does not recreate a failed host peer when automatic reconnect is disabled', async () => {
    vi.useFakeTimers();
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter: createAdapter(),
      autoReconnect: false,
      reconnectBaseDelayMs: 1,
      reconnectMaxDelayMs: 1,
      bindVisibility: false,
    });

    sync.startHost('room-1');
    FakePeer.instances[0].emit('error', new Error('network failure'));
    await vi.advanceTimersByTimeAsync(10);
    expect(FakePeer.instances).toHaveLength(1);
    sync.stop();
  });

  it.each([
    { event: 'visibilitychange', maxDelay: 15_000 },
    { event: 'visibilitychange', maxDelay: 60_000 },
    { event: 'online', maxDelay: 60_000 },
  ])('interrupts a $maxDelay ms backoff on $event once and resets the retry delay', async ({ event, maxDelay }) => {
    vi.useFakeTimers();
    const lifecycle = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    const sync = createP2PHandshakeSync({
      Peer: FakePeer, adapter: createAdapter(), lifecycleTarget: lifecycle, reconnectMaxDelayMs: maxDelay,
    });
    sync.joinRoom('room-1');
    const latest = () => FakePeer.instances[FakePeer.instances.length - 1];
    const fail = () => latest().emit('error', { type: 'peer-unavailable' });
    for (let delay = 1_000; delay < maxDelay; delay *= 2) {
      fail();
      await vi.advanceTimersByTimeAsync(delay);
    }
    fail();
    await vi.advanceTimersByTimeAsync(500);
    const before = FakePeer.instances.length;
    lifecycle.visibilityState = 'visible';
    (event === 'online' ? window : lifecycle).dispatchEvent(new Event(event));
    expect(FakePeer.instances).toHaveLength(before + 1);
    fail();
    window.dispatchEvent(new Event('online'));
    lifecycle.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(999);
    expect(FakePeer.instances).toHaveLength(before + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakePeer.instances).toHaveLength(before + 2);
    const link = await openClientConnection(latest());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(link.open).toBe(true);
    sync.stop();
    window.dispatchEvent(new Event('online'));
    lifecycle.dispatchEvent(new Event('visibilitychange'));
    expect(FakePeer.instances).toHaveLength(before + 2);
  });

  it('retries when a suspended client returns to a visible page without a connection', async () => {
    vi.useFakeTimers();
    let visibilityListener: (() => void) | undefined;
    const lifecycle = {
      visibilityState: 'hidden',
      addEventListener: vi.fn((_event: 'visibilitychange', listener: () => void) => { visibilityListener = listener; }),
      removeEventListener: vi.fn(),
    };
    const sync = createP2PHandshakeSync({
      Peer: FakePeer,
      adapter: createAdapter(),
      reconnectBaseDelayMs: 1,
      reconnectMaxDelayMs: 1,
      lifecycleTarget: lifecycle,
    });

    sync.joinRoom('room-1');
    window.dispatchEvent(new Event('online'));
    expect(FakePeer.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000); // Suspended during initial registration.
    lifecycle.visibilityState = 'visible';
    visibilityListener?.();
    await vi.advanceTimersByTimeAsync(1);
    expect(FakePeer.instances).toHaveLength(2);
    sync.stop();
    expect(lifecycle.removeEventListener).toHaveBeenCalledOnce();
  });
});
