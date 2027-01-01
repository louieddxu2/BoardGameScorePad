// Only opaque, authenticated frames cross this room. The score sheet and
// encryption key never enter its storage, logs, request headers or URL.
const PROTOCOL = 'scorepad-v1';
const MAX_PLAYERS = 32;
const MAX_FRAME = 1024 * 1024;
const channelPattern = /^\/v1\/([a-f0-9]{64})$/;
const connectionPattern = /^[a-f0-9]{32}$/;
const decoder = new TextDecoder();

const reject = status => new Response(null, { status });
const digest = async secret => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const channel = channelPattern.exec(url.pathname)?.[1];
    if (!channel || url.search || request.method !== 'GET') return reject(404);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reject(426);
    const origin = request.headers.get('Origin');
    if (!origin || !env.ALLOWED_ORIGINS?.split(',').some(value => value.trim() === origin)) return reject(403);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!(await env.HANDSHAKES.limit({ key: ip })).success) return reject(429);

    // Only the creator knows the preimage of the channel name. Scanning an
    // invitation is sufficient to join but never to open or take over a room.
    const auth = /^scorepad-v1,\s*([a-f0-9]{64})(?:\.([a-f0-9]{64}))?$/.exec(request.headers.get('Sec-WebSocket-Protocol') || '');
    if (!auth || (auth[2] && await digest(auth[2]) !== channel)) return reject(403);
    const headers = new Headers({ Upgrade: 'websocket', 'X-Access': auth[1], 'X-Role': auth[2] ? 'host' : 'guest' });
    return env.ROOMS.get(env.ROOMS.idFromName(channel)).fetch('https://relay.internal/', { headers });
  },
};

export class ScoreRoom {
  constructor(ctx) {
    this.ctx = ctx;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  find(tag) {
    return this.ctx.getWebSockets(tag).find(socket => socket.readyState === 1);
  }

  closeGuests(generation) {
    for (const guest of this.ctx.getWebSockets('guest')) {
      if (guest.readyState === 1 && guest.deserializeAttachment().generation === generation) guest.close(1001, 'Host offline');
    }
  }

  fetch(request) {
    const host = this.find('host');
    const isHost = request.headers.get('X-Role') === 'host';
    const access = request.headers.get('X-Access');
    const current = host?.deserializeAttachment();
    if (current && current.access !== access) return reject(403);
    if (!isHost) {
      if (!current) return reject(403);
      const guests = this.ctx.getWebSockets('guest').filter(guest =>
        guest.readyState === 1 && guest.deserializeAttachment().generation === current.id);
      if (guests.length >= MAX_PLAYERS) return reject(429);
    }

    const [client, socket] = Object.values(new WebSocketPair());
    const id = crypto.randomUUID().replaceAll('-', '');
    const generation = isHost ? id : current.id;
    this.ctx.acceptWebSocket(socket, isHost ? ['host'] : ['guest', id]);
    socket.serializeAttachment({ id, generation, isHost, access: isHost ? access : null, since: Date.now(), count: 0, bytes: 0 });
    if (isHost) {
      // The outer Worker already verified the owner. A half-open socket
      // may never send a close, so retire its generation synchronously.
      if (host) {
        host.close(4001, 'Host replaced');
        this.closeGuests(current.id);
      }
      socket.send('ready');
    } else {
      socket.send('open:' + id);
      host.send('open:' + id);
    }
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': PROTOCOL } });
  }

  webSocketMessage(socket, frame) {
    if (socket.readyState !== 1) return;
    const state = socket.deserializeAttachment();
    const now = Date.now();
    if (now - state.since >= 10_000) {
      state.since = now;
      state.count = state.bytes = 0;
    }
    const size = typeof frame === 'string' ? frame.length : frame.byteLength;
    state.bytes += size;
    const scale = state.isHost ? MAX_PLAYERS : 1;
    if (size > MAX_FRAME || ++state.count > 160 * scale || state.bytes > 4 * MAX_FRAME * scale) {
      socket.close(1008, 'Rate limit');
      return;
    }
    socket.serializeAttachment(state);
    if (typeof frame === 'string') {
      const target = state.isHost && /^close:([a-f0-9]{32})$/.exec(frame)?.[1];
      if (!target) return socket.close(1008, 'Invalid control');
      const guest = this.find(target);
      if (guest?.deserializeAttachment().generation === state.generation) guest.close(1000, 'Left');
      return;
    }
    if (size < 60) return socket.close(1008, 'Invalid packet');
    const id = decoder.decode(new Uint8Array(frame, 0, 32));
    if (!connectionPattern.test(id) || (!state.isHost && id !== state.id)) {
      return socket.close(1008, 'Invalid recipient');
    }
    // A player can only talk to the host, never directly to other players.
    const dest = this.find(state.isHost ? id : 'host');
    if (dest && dest.deserializeAttachment().generation === state.generation) dest.send(frame);
  }

  webSocketClose(socket) {
    const state = socket.deserializeAttachment();
    if (state.isHost) {
      this.closeGuests(state.id);
    } else {
      const host = this.find('host');
      if (host?.deserializeAttachment().id === state.generation) host.send('close:' + state.id);
    }
    socket.close(1000);
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
