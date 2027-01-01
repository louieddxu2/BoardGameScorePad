import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import { util } from 'peerjs';
import { createPeerNetwork } from '../src/test/peerNetworkFixture';
import { createRuntimeStore, createBindingStore, createDeliveryStore } from '../src/test/multiplayerRuntimeFixture';
import { createMultiplayerP2PRuntimeTransport } from '../src/features/multiplayer/multiplayerP2PRuntimeTransport';
import { createMultiplayerHostRoomRuntime, createMultiplayerPlayerRoomRuntime } from '../src/features/multiplayer/multiplayerRoomRuntime';
import { createScoreStateSyncAdapter } from '../src/features/multiplayer/scoreStateSyncAdapter';
import { createRelayAccess, relayFragment, parseRelayFragment, getRelayEndpoint } from '../src/features/multiplayer/relay/roomAccess';
import { RelayConnection } from '../src/features/multiplayer/relay/relayConnection';
import { installRelayFixture } from './workerFixture';
import { ScoreRoom } from './worker';
import { restoreMultiplayerHostRoomRuntime } from '../src/features/multiplayer/multiplayerRoomRuntime';
import { createMultiplayerLocalStore } from '../src/features/multiplayer/multiplayerLocalStore';
import { multiplayerDeliveryStore } from '../src/features/multiplayer/multiplayerDeliveryStore';
import { db } from '../src/db';
import { createMultiplayerSessionManager } from '../src/features/multiplayer/multiplayerSessionManager';

vi.mock('../src/db', async () => {
  const { default: Dexie } = await import('dexie');
  const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
  const database = new Dexie('relay-host-handoff', { indexedDB, IDBKeyRange });
  database.version(1).stores({
    sessions: 'id', templates: 'id', builtins: 'id', multiplayerRooms: 'roomId, sessionId',
    multiplayerSequences: 'id', multiplayerPatchReceipts: 'id, roomId',
  });
  return { db: database };
});

const locally = process.env.SCOREPAD_LOCAL_RELAY_TEST === '1';
const roomId = 'scorepad-test-room';
const wait = fn => vi.waitFor(fn, { timeout: 3500, interval: 15 });
const transportStops = [];
let network, fixture, access, sockets;
const makeTransport = options => {
  const transport = createMultiplayerP2PRuntimeTransport(options);
  transportStops.push(() => transport.stop());
  return transport;
};
const noRoute = class { constructor() { throw new Error('Peer server unreachable'); } };
const dormant = class { on() {} destroy() {} };
const adapter = () => ({
  getScope: () => ({ roomKey: roomId, sessionStart: 0 }), listMetas: async () => [],
  getItem: async () => null, upsertRemoteItem: vi.fn(),
});
const guestAccess = () => parseRelayFragment(relayFragment(access));

beforeEach(async () => {
  // jsdom and Node each have their own ArrayBuffer constructor. Return
  // browser-realm buffers to PeerJS just as the browser Web Crypto API does.
  const subtle = webcrypto.subtle;
  vi.stubGlobal('crypto', {
    randomUUID: () => webcrypto.randomUUID(),
    getRandomValues: bytes => webcrypto.getRandomValues(bytes),
    subtle: {
      importKey: subtle.importKey.bind(subtle), digest: subtle.digest.bind(subtle), encrypt: subtle.encrypt.bind(subtle),
      deriveKey: subtle.deriveKey.bind(subtle), sign: subtle.sign.bind(subtle), verify: subtle.verify.bind(subtle),
      decrypt: async (...args) => Uint8Array.from(new Uint8Array(await subtle.decrypt(...args))).buffer,
    },
  });
  vi.stubGlobal('Blob', class extends Blob {
    arrayBuffer() {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    }
  });
  network = createPeerNetwork(util);
  if (locally) {
    sockets = [];
    const Socket = createRequire(import.meta.url)('ws');
    vi.stubGlobal('WebSocket', class extends Socket {
      constructor(url, protocols) {
        super(url, protocols, { origin: 'http://localhost:5173' });
        sockets.push(this);
      }
      set onmessage(handler) {
        this.on('message', (payload, binary) => handler({ data: binary ? Uint8Array.from(new Uint8Array(payload)).buffer : payload.toString() }));
      }
    });
    vi.stubEnv('VITE_MULTIPLAYER_RELAY_URL', 'ws://127.0.0.1:8797');
  } else {
    fixture = installRelayFixture();
    sockets = fixture.clients;
    vi.stubEnv('VITE_MULTIPLAYER_RELAY_URL', 'wss://relay.test');
  }
  access = await createRelayAccess();
  expect(access.owner).toHaveLength(64);
});
afterEach(async () => {
  for (const stop of transportStops.splice(0)) stop();
  network.close();
  vi.useRealTimers();
  await new Promise(resolve => setTimeout(resolve, 25));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (fixture) expect(fixture.issues).toEqual([]);
});

it('keeps the owner proof private and only connects to a trusted, configured endpoint', async () => {
  expect(guestAccess()).toEqual({ channel: access.channel, key: access.key });
  expect(relayFragment(access)).not.toContain(access.owner);
  expect(parseRelayFragment(relayFragment(access) + '.extra')).toBeUndefined();
  for (const invalid of ['http://bad.test', 'ws://example.com', 'wss://a:b@test.org', 'wss://test.org/?foo=1', '']) {
    expect(getRelayEndpoint(invalid)).toBeUndefined();
  }
  vi.stubEnv('VITE_MULTIPLAYER_RELAY_URL', '');
  expect((await createRelayAccess()).key).toHaveLength(64);
  expect(() => makeTransport({ Peer: network.Peer, adapter: adapter() })).toThrow('multiplayer_invitation_required');
  const host = makeTransport({ Peer: network.Peer, adapter: adapter(), relay: access });
  host.startHost(roomId);
  await wait(() => expect(host.getRoutes()).toMatchObject({ directReady: true, relayEnabled: false }));
});

it('requires the QR secret over WebRTC even if the relay is disabled, on every connection', async () => {
  vi.stubEnv('VITE_MULTIPLAYER_RELAY_URL', '');
  access = await createRelayAccess();
  const sheet = { ...adapter(), listMetas: vi.fn(async () => []) };
  const host = makeTransport({ Peer: network.Peer, relay: access, adapter: sheet });
  host.startHost(roomId);
  const join = relay => {
    const player = makeTransport({ Peer: network.Peer, adapter: adapter(), relay });
    player.joinRoom(roomId);
    return player;
  };
  const bad = join({ ...guestAccess(), key: '0'.repeat(64) });
  await wait(() => expect(network.packets).toContain('invite:guest'));
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(host.getConnectionCount()).toBe(0);
  expect(bad.getConnectionCount()).toBe(0);
  expect(sheet.listMetas).not.toHaveBeenCalled();
  expect(network.packets).not.toContain('HELLO');
  bad.stop();
  const pending = network.holdPackets(({ message }) => message.type === 'invite:host');
  const valid = join(guestAccess());
  await wait(() => expect(pending.heldCount).toBe(1));
  expect(host.getConnectionCount()).toBe(0);
  expect(valid.getConnectionCount()).toBe(0);
  expect(sheet.listMetas).not.toHaveBeenCalled();
  pending.release();
  await wait(() => expect(host.getConnectionCount()).toBe(1));
  expect(valid.getConnectionCount()).toBe(1);
  expect(network.packets).toContain('HELLO');
  expect(sockets).toHaveLength(0);
});

// Each tab has a separate manager. SessionView renders its published session,
// which can differ from both the runtime and the last durable snapshot.
const managers = new WeakMap();
async function withView(create) {
  const manager = createMultiplayerSessionManager();
  const runtime = await create(manager.createRuntimeCallbacks(roomId).onSessionSnapshot);
  manager.register(roomId, runtime);
  manager.attachView(roomId);
  managers.set(runtime, manager);
  return runtime;
}
const visible = runtime => managers.get(runtime).get(roomId).session;

async function openSheet(store = createRuntimeStore(), delivery = createDeliveryStore(), onHostSuperseded) {
  const column = { id: 'points', name: 'Points', formula: 'a1', inputType: 'keypad', isScoring: true, rounding: 'none' };
  const template = { id: 't1', name: 'Scorepad secret name', columns: [column], createdAt: 1, updatedAt: 1,
    description: 'z'.repeat(40_000) };
  const session = { id: 's1', templateId: template.id, name: template.name, startTime: 1, status: 'active',
    players: [{ id: 'p1', name: 'P1', color: '#fff', scores: {}, totalScore: 0 }] };
  session.players.push({ ...session.players[0], id: 'p2', name: 'P2' });
  const hostTransport = makeTransport({ Peer: network.Peer, relay: access,
    adapter: createScoreStateSyncAdapter({ roomId, role: 'host', store }) });
  const host = await withView(onSessionSnapshot => createMultiplayerHostRoomRuntime({
    roomId, hostDeviceId: 'host', template, session, store, deliveryStore: delivery,
    transport: hostTransport, onHostSuperseded, onSessionSnapshot,
  }));
  host.start();
  await wait(() => expect(hostTransport.getRoutes()).toMatchObject({ relayReady: true, directReady: true, relay: 0 }));
  expect((await store.getRoom(roomId)).localRelay).toEqual(access);
  expect(JSON.stringify(host.session.createBootstrapMessage())).not.toContain(access.owner);
  expect(host.inviteFragment).toEqual(relayFragment(access));

  async function join(Peer, deviceId, onCompletionReceived) {
    const local = createRuntimeStore();
    const deliveryStore = createDeliveryStore();
    const bindingStore = createBindingStore();
    const closed = vi.fn();
    let runtime;
    const transport = makeTransport({ Peer, relay: guestAccess(), forceInitialSync: true,
      adapter: createScoreStateSyncAdapter({ roomId, role: 'player', store: {
        ...local, async applyRemoteBootstrap(bootstrapMessage) {
          if (runtime) return runtime.receive(bootstrapMessage);
          runtime = await withView(onSessionSnapshot => createMultiplayerPlayerRoomRuntime({
            bootstrapMessage, deviceId, store: local, transport, deliveryStore, bindingStore,
            onOwnershipReturned: closed, onCompletionReceived, onSessionSnapshot,
          }));
        },
      } }),
    });
    transport.joinRoom(roomId);
    await wait(() => expect(runtime?.session.template.description?.length).toBe(40_000));
    expect((await local.getRoom(roomId)).localRelay).toEqual(guestAccess());
    return { runtime, transport, closed, deliveryStore, bindingStore, local };
  }

  return { host, template, session, join, store, hostTransport };
}

it('supports a direct guest alongside an encrypted guest, including board transfer, ACK, broadcast and completion', async () => {
  const { host, template, session, join } = await openSheet();
  const direct = await join(network.Peer, 'phone1');
  expect(direct.runtime.getRoutes()).toMatchObject({ webRtc: 1, relay: 0 });
  if (fixture) expect(fixture.clients).toHaveLength(1);
  const cloud = await join(noRoute, 'phone2');
  expect(cloud.runtime.getRoutes()).toMatchObject({ direct: 0, relay: 1 });
  expect(host.getRoutes()).toMatchObject({ webRtc: 1, relay: 1 });
  expect(host.getConnectionCount()).toBe(2);
  if (fixture) {
    const relayFrames = fixture.packets.length;
    window.dispatchEvent(new Event('online'));
    await network.flush();
    expect(network.packets.filter(type => type === 'direct:ping')).toHaveLength(2);
    expect(network.packets.filter(type => type === 'direct:pong')).toHaveLength(2);
    expect(fixture.packets).toHaveLength(relayFrames);
  }
  cloud.runtime.controller.claimPlayer('p1');
  await wait(() => expect(host.getParticipantClaims()).toEqual({ p1: 1 }));
  await cloud.runtime.controller.queueScoreValuePatch({
    actor: { role: 'player', playerId: 'p1' }, targetPlayerId: 'p1', colId: 'points', scoreValue: { parts: [17] },
  });
  await wait(async () => {
    expect(await cloud.deliveryStore.listOutbox(roomId, session.id)).toEqual([]);
    for (const runtime of [host, direct.runtime, cloud.runtime]) expect(runtime.session.session.players[0].totalScore).toBe(17);
  });
  if (fixture) {
    const binary = fixture.packets.map(frame => new TextDecoder().decode(frame)).join('');
    expect(fixture.packets.length).toBeGreaterThan(10);
    for (const value of [roomId, template.name, 'score:valuePatch', access.key]) expect(binary).not.toContain(value);
    expect(JSON.stringify(fixture.attempts)).not.toContain(access.key);
    expect(JSON.stringify(fixture.attempts[1])).not.toContain(access.owner);
  }
  // Drop only the relayed phone. Score changes should survive the disconnect.
  sockets[1].close();
  await wait(() => expect(cloud.runtime.getConnectionCount()).toBe(0));
  await cloud.runtime.controller.queueScoreValuePatch({
    actor: { role: 'player', playerId: 'p1' }, targetPlayerId: 'p1', colId: 'points', scoreValue: { parts: [24] },
  });
  expect(await cloud.deliveryStore.listOutbox(roomId, session.id)).toHaveLength(1);
  expect(host.session.session.players[0].totalScore).toBe(17);
  await wait(async () => {
    expect(host.getRoutes()).toMatchObject({ webRtc: 1, relay: 1 });
    expect(await cloud.deliveryStore.listOutbox(roomId, session.id)).toEqual([]);
    for (const runtime of [host, direct.runtime, cloud.runtime]) expect(runtime.session.session.players[0].totalScore).toBe(24);
  });
  await host.controller.complete();
  await wait(() => {
    expect(cloud.closed).toHaveBeenCalledOnce();
    expect(direct.closed).toHaveBeenCalledOnce();
    expect(host.getConnectionCount()).toBe(0);
  });
}, 15_000);

it.each([1, 3, 5])('relays one score change to %i guests without rebroadcasting to the sender', async count => {
  // Count only client-to-Worker frames, including encrypted handshake messages.
  const send = vi.spyOn(WebSocket.prototype, 'send');
  const queued = vi.spyOn(RelayConnection.prototype, 'send');
  const inbound = () => send.mock.contexts.filter(socket => sockets.includes(socket)).length;
  try {
    const { host, join, session } = await openSheet();
    const guests = [];
    for (let i = 0; i < count; i++) {
      const guest = await join(noRoute, 'phone-' + i);
      guests.push(guest);
      guest.runtime.controller.claimPlayer('p1');
      await wait(async () => expect(await guest.bindingStore.get(roomId + ':phone-' + i)).toBeDefined());
    }
    await wait(() => expect(host.getParticipantClaims()).toEqual({ p1: count }));
    // Encryption finishes after a message is queued. Count updates only once the last claim reply has left.
    await wait(() => {
      expect(queued.mock.calls.filter(([message]) => message.type === 'room:set-player-claims-result')).toHaveLength(count);
      expect(inbound()).toBe(queued.mock.calls.length);
    });
    const setup = inbound();
    const source = guests[0];
    for (const score of [17, 24]) {
      await source.runtime.controller.queueScoreValuePatch({
        actor: { role: 'player', playerId: 'p1' }, targetPlayerId: 'p1', colId: 'points', scoreValue: { parts: [score] },
      });
      await wait(async () => {
        expect(await source.deliveryStore.listOutbox(roomId, session.id)).toEqual([]);
        for (const guest of guests) expect(guest.runtime.session.session.players[0].totalScore).toBe(score);
      });
    }
    const updates = inbound() - setup;
    expect(updates).toBe(2 * (count + 1));
    await host.controller.complete();
    await wait(() => expect(host.getConnectionCount()).toBe(0));
    // Changes to the join or completion budget should update the capacity estimate.
    expect(setup).toBeLessThanOrEqual(22 * count);
    expect(inbound() - setup - updates).toBeLessThanOrEqual(3 * count);
  } finally {
    send.mockRestore();
    queued.mockRestore();
  }
}, 12_000);

it('can open the room without PeerJS, does not count standby and reconnects after the host returns', async () => {
  const ready = vi.fn();
  const openHost = () => {
    const host = makeTransport({ Peer: noRoute, relay: access, adapter: adapter(), onHostReadyChange: ready });
    host.startHost(roomId);
    return host;
  };
  const first = openHost();
  await wait(() => expect(ready).toHaveBeenCalledWith(true));
  expect(first.getRoutes()).toMatchObject({ relay: 0, direct: 0, directReady: false, relayReady: true });
  const player = makeTransport({ Peer: noRoute, relay: guestAccess(), adapter: adapter() });
  const connections = vi.fn();
  player.setConnectionChangeHandler(connections);
  player.joinRoom(roomId);
  await wait(() => expect(player.getConnectionCount()).toBe(1));
  first.stop();
  await wait(() => expect(player.getConnectionCount()).toBe(0));
  const second = openHost();
  await wait(() => expect(second.getConnectionCount()).toBe(1));
  await wait(() => expect(player.getRoutes().relay).toBe(1));
  expect(connections.mock.calls.map(([count]) => count)).toEqual([0, 1, 0, 1]);
}, 12_000);

it.runIf(!locally)('lets a verified host replace an OPEN socket and retires only the previous generation without a retry loop', async () => {
  const start = relay => {
    const host = makeTransport({ Peer: noRoute, relay, adapter: adapter() });
    host.startHost(roomId);
    return host;
  };
  const first = start(access);
  await wait(() => expect(first.getRoutes().relayReady).toBe(true));
  const guest = makeTransport({ Peer: noRoute, relay: guestAccess(), adapter: adapter() });
  guest.joinRoom(roomId);
  await wait(() => expect(first.getConnectionCount()).toBe(1));
  const [oldHost, oldGuest] = sockets.map(socket => socket.server);
  const wrongKey = start({ ...access, key: '0'.repeat(64) });
  await wait(() => expect(sockets[2]?.readyState).toBe(3));
  wrongKey.stop();
  expect(oldHost.readyState).toBe(WebSocket.OPEN);
  expect(oldGuest.readyState).toBe(WebSocket.OPEN);

  const second = start(access);
  await wait(() => expect(second.getRoutes().relayReady).toBe(true));
  await wait(() => expect(first.getRoutes().relayReady).toBe(false));
  expect(oldHost.readyState).not.toBe(WebSocket.OPEN);
  expect(oldGuest.readyState).not.toBe(WebSocket.OPEN);
  await wait(() => expect(second.getConnectionCount()).toBe(1));
  await wait(() => expect(guest.getConnectionCount()).toBe(1));
  const room = new ScoreRoom(fixture.rooms.get(access.channel));
  room.webSocketClose(oldHost);
  room.webSocketClose(oldGuest);
  const receive = vi.fn();
  second.setMessageReceiver(receive);
  expect(guest.sendToHost({ type: 'test:after-takeover' })).toBe(true);
  await wait(() => expect(receive).toHaveBeenCalledOnce());
  expect(first.getConnectionCount()).toBe(0);
  expect(sockets).toHaveLength(5); // Two hosts, rejected key, guest before and after.
}, 10_000);

it('keeps the direct path when a relay is unavailable and rejects bogus owner and guest credentials', async () => {
  const host = makeTransport({ Peer: network.Peer, adapter: adapter(), relay: access });
  host.startHost(roomId);
  await wait(() => expect(host.getRoutes().relayReady).toBe(true));
  const badHost = makeTransport({ Peer: noRoute, relay: { ...access, owner: '0'.repeat(64) }, adapter: adapter() });
  const badGuest = makeTransport({ Peer: noRoute, relay: { ...guestAccess(), key: '1'.repeat(64) }, adapter: adapter() });
  const direct = makeTransport({ Peer: network.Peer, relay: guestAccess(), adapter: adapter() });
  badHost.startHost(roomId);
  badGuest.joinRoom(roomId);
  direct.joinRoom(roomId);
  await wait(() => expect(direct.getConnectionCount()).toBe(1));
  await new Promise(resolve => setTimeout(resolve, 120));
  expect(badHost.getRoutes().relayReady).toBe(false);
  expect(badGuest.getConnectionCount()).toBe(0);
  expect(host.getRoutes()).toMatchObject({ relay: 0, webRtc: 1 });
  if (fixture) {
    fixture.clients[0].close();
    await wait(() => expect(host.getRoutes()).toMatchObject({ relayReady: false, directReady: true, webRtc: 1 }));
  }
});

it('tries WebRTC again on relay loss and keeps one route after recovery', async () => {
  const host = makeTransport({ Peer: network.Peer, adapter: adapter(), relay: access });
  host.startHost(roomId);
  await wait(() => expect(host.getRoutes().relayReady).toBe(true));
  let available = false;
  const intermittent = class {
    constructor(...args) {
      if (!available) throw new Error('No signaling service');
      return new network.Peer(...args);
    }
  };
  const guest = makeTransport({ Peer: intermittent, adapter: adapter(), relay: guestAccess() });
  guest.joinRoom(roomId);
  await wait(() => expect(guest.getRoutes().relay).toBe(1));
  available = true;
  sockets[1].close();
  await wait(() => {
    expect(guest.getRoutes()).toMatchObject({ webRtc: 1, relay: 0 });
    expect(host.getRoutes()).toMatchObject({ webRtc: 1, relay: 0 });
  });
  const received = vi.fn();
  host.setMessageReceiver(received);
  expect(guest.sendToHost({ type: 'test:healthy' })).toBe(true);
  await wait(() => expect(received).toHaveBeenCalledOnce());
  expect(sockets).toHaveLength(2);
});

it('isolates a rejected sheet upload while the other phone stays connected', async () => {
  const failedSignaling = class extends dormant {
    on(event, notify) {
      if (event === 'error') queueMicrotask(() => notify(new Error('No signaling service')));
    }
  };
  const host = makeTransport({ Peer: failedSignaling, adapter: adapter(), relay: access });
  const received = vi.fn();
  host.setMessageReceiver(received);
  host.startHost(roomId);
  await wait(() => expect(host.getRoutes().relayReady).toBe(true));
  const join = () => {
    const guest = makeTransport({ Peer: failedSignaling, adapter: adapter(), relay: guestAccess() });
    guest.joinRoom(roomId);
    return guest;
  };
  const first = join();
  const second = join();
  await wait(() => expect(host.getRoutes().relay).toBe(2));
  expect(first.sendToHost({ type: 'ITEM_START', itemId: 'test', totalChunks: 1, metadata: {} })).toBe(true);
  await wait(() => expect(first.getConnectionCount()).toBe(0));
  first.stop();
  expect(host.getRoutes().relay).toBe(1);
  expect(second.sendToHost({ type: 'test:healthy' })).toBe(true);
  await wait(() => expect(received).toHaveBeenCalledWith({ type: 'test:healthy' }, expect.anything()));
});

it.runIf(!locally)('refuses origins outside the allowlist and applies the upgrade limit before allocating a room', async () => {
  const host = makeTransport({ Peer: network.Peer, adapter: adapter(), relay: access });
  fixture.setOrigin('https://untrusted.test');
  host.startHost(roomId);
  await wait(() => expect(sockets[0]?.readyState).toBe(3));
  expect(fixture.rooms.size).toBe(0);
  expect(host.getRoutes().directReady).toBe(true);
  fixture.setOrigin('https://app.test');
  fixture.env.HANDSHAKES.limit = async () => ({ success: false });
  const other = makeTransport({ Peer: noRoute, adapter: adapter(), relay: access });
  other.startHost(roomId);
  await wait(() => expect(sockets[1]?.readyState).toBe(3));
  expect(fixture.rooms.size).toBe(0);
});

it.runIf(!locally)('starts fallback only after a stalled direct attempt and cancels it on stop', async () => {
  vi.useFakeTimers();
  const a = makeTransport({ Peer: dormant, adapter: adapter(), relay: guestAccess() });
  a.joinRoom(roomId);
  await vi.advanceTimersByTimeAsync(4999);
  expect(fixture.clients).toHaveLength(0);
  a.stop();
  const b = makeTransport({ Peer: dormant, adapter: adapter(), relay: guestAccess() });
  b.joinRoom(roomId);
  await vi.advanceTimersByTimeAsync(5000);
  await vi.waitFor(() => expect(fixture.clients).toHaveLength(1));
  b.stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fixture.clients).toHaveLength(1);
});

const score = (guest, id, amount) => guest.runtime.controller.queueScoreValuePatch({
  actor: { role: 'player', playerId: id }, targetPlayerId: id, colId: 'points', scoreValue: { parts: [amount] },
});
const outbox = guest => guest.deliveryStore.listOutbox(roomId, 's1');
const totals = session => session.players.map(player => player.totalScore);
async function checkScores(host, store, guest, expected) {
  await wait(async () => {
    expect(totals(visible(host))).toEqual(expected);
    expect(totals(visible(guest.runtime))).toEqual(expected);
    expect(totals(host.session.session)).toEqual(expected);
    expect(totals(guest.runtime.session.session)).toEqual(expected);
    expect(totals(await store.getSession('s1'))).toEqual(expected);
    expect(totals(await guest.local.getSession('s1'))).toEqual(expected);
    expect(await outbox(guest)).toHaveLength(0);
  });
}

it.runIf(!locally)('hands both host routes to one tab, fences old writes and resumes the latest confirmed scores', async () => {
  const storeA = createMultiplayerLocalStore('page-a');
  const moved = vi.fn();
  const { host, join, hostTransport } = await openSheet(storeA, multiplayerDeliveryStore, moved);
  const restore = async store => {
    const transport = makeTransport({ Peer: network.Peer, relay: access,
      adapter: createScoreStateSyncAdapter({ roomId, role: 'host', store }) });
    const runtime = await withView(onSessionSnapshot => restoreMultiplayerHostRoomRuntime({
      store, roomId, deliveryStore: multiplayerDeliveryStore, transport, onSessionSnapshot,
    }));
    runtime.start();
    return runtime;
  };
  let second, third;
  try {
    const direct = await join(network.Peer, 'direct');
    const cloud = await join(noRoute, 'cloud');
    direct.runtime.controller.claimPlayer('p1');
    cloud.runtime.controller.claimPlayer('p2');
    await wait(() => expect(host.getParticipantClaims()).toEqual({ p1: 1, p2: 1 }));
    const storeB = createMultiplayerLocalStore('page-b');
    const read = storeB.getSession;
    const load = vi.spyOn(storeB, 'getSession').mockImplementationOnce(async id => {
      const beforeScore = await read(id);
      // Commit a score between the new tab's read and its takeover transaction.
      await score(direct, 'p1', 17);
      await checkScores(host, storeA, direct, [17, 0]);
      return beforeScore;
    });
    const stale = host.session.session;
    second = await restore(storeB);
    expect(load).toHaveBeenCalledTimes(2);
    expect(second.session.session.players[0].totalScore).toBe(17);
    expect(await host.hostStore.persistAcceptedSnapshot({
      roomId, session: stale, revision: 90, updatedAt: Date.now(),
      receipt: { id: 'stale' }, sequence: { id: 'stale' },
    })).toBe(false);
    expect(await db.multiplayerSequences.get('stale')).toBeUndefined();
    expect(await host.controller.applyLocalSession({ ...stale, note: 'stale tab' })).toBeNull();
    await wait(() => expect(moved).toHaveBeenCalledOnce());
    expect(hostTransport.getConnectionCount()).toBe(0);
    expect(hostTransport.getRoutes()).toMatchObject({ directReady: false, relayReady: false });
    await wait(() => expect(second.getParticipantClaims()).toEqual({ p1: 1, p2: 1 }));
    await score(cloud, 'p2', 24);
    await checkScores(second, storeB, cloud, [17, 24]);
    await checkScores(second, storeB, direct, [17, 24]);
    expect(await db.multiplayerPatchReceipts.count()).toBe(2);
    second.stop();
    third = await restore(storeA);
    await wait(() => expect(third.getParticipantClaims()).toEqual({ p1: 1, p2: 1 }));
    await checkScores(third, storeA, direct, [17, 24]);
    expect(await host.hostStore.persistSnapshot({
      roomId, session: stale, revision: 91, updatedAt: Date.now(),
    })).toBe(false);
    expect(third.session.revision).toBe(3);
    expect(third.session.session.note).toBeUndefined();
  } finally {
    host.stop();
    second?.stop();
    third?.stop();
    await db.delete();
  }
}, 15_000);

it.runIf(!locally)('queues ordered inputs until re-claim after changing from relay to direct', async () => {
  const { host, join, store } = await openSheet();
  let online = false;
  const Phone = class { constructor() {
    if (!online) throw new Error('offline');
    return new network.Peer();
  } };
  const guest = await join(Phone, 'phone');
  guest.runtime.controller.claimPlayer('p1');
  await wait(async () => expect(await guest.bindingStore.get(roomId + ':phone')).toBeDefined());
  const gate = network.holdPackets(({ message }) => message.type === 'room:claim-result' || message.type === 'room:set-player-claims-result');
  online = true;
  sockets[1].close();
  await wait(() => expect(gate.heldCount).toBeGreaterThan(0));
  await score(guest, 'p1', 12);
  await score(guest, 'p1', 31);
  await network.flush();
  expect(network.packets.filter(type => type === 'score:valuePatch')).toHaveLength(0);
  expect(await outbox(guest)).toHaveLength(2);
  expect(totals(visible(guest.runtime))).toEqual([31, 0]);
  expect(totals(visible(host))).toEqual([0, 0]);
  expect(totals(await store.getSession('s1'))).toEqual([0, 0]);
  expect(totals(await guest.local.getSession('s1'))).toEqual([0, 0]);
  expect(totals(host.session.session)).toEqual([0, 0]);
  gate.release();
  await checkScores(host, store, guest, [31, 0]);
  expect(host.session.revision).toBe(3);
  expect(network.packets.filter(type => type === 'score:valuePatch')).toHaveLength(2);
});

it('restores the latest selection even when its confirmation was lost', async () => {
  const { host, join, store } = await openSheet();
  let link;
  class Phone extends network.Peer {
    connect(id, options) { return link = super.connect(id, options); }
  }
  const guest = await join(Phone, 'phone');
  guest.runtime.controller.claimPlayer('p1');
  await wait(async () => expect(await guest.bindingStore.get(roomId + ':phone')).toBeDefined());
  await network.flush();
  const gate = network.holdPackets(({ message }) => message.type === 'room:set-player-claims-result');
  expect(guest.runtime.controller.setPlayerClaims(['p2'])).toBe(true);
  await wait(() => expect(gate.heldCount).toBe(1));
  await wait(async () => expect((await guest.bindingStore.get(roomId + ':phone')).playerIds).toEqual(['p2']));
  link.close();
  gate.release({ deliverAfterClose: true });
  await score(guest, 'p2', 38);
  await wait(() => expect(host.getParticipantClaims()).toEqual({ p2: 1 }));
  await checkScores(host, store, guest, [0, 38]);
  expect(host.session.revision).toBe(2);
});

it('warns about an unconfirmed input before returning the final sheet', async () => {
  const { host, join } = await openSheet();
  const ended = vi.fn();
  const guest = await join(network.Peer, 'phone', ended);
  guest.runtime.controller.claimPlayer('p1');
  await wait(async () => expect(await guest.bindingStore.get(roomId + ':phone')).toBeDefined());
  network.holdPackets(({ message }) => message.type === 'score:valuePatch');
  await score(guest, 'p1', 19);
  expect(await outbox(guest)).toHaveLength(1);
  await host.controller.complete();
  await wait(() => expect(guest.closed).toHaveBeenCalledOnce());
  expect(ended).toHaveBeenCalledWith(true);
  expect(ended.mock.invocationCallOrder[0]).toBeLessThan(guest.closed.mock.invocationCallOrder[0]);
});
