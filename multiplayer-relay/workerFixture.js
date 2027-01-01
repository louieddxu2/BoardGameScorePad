import { vi } from 'vitest';
import worker, { ScoreRoom } from './worker';

// Model only the Workers platform boundary. Each event gets a fresh instance,
// as after a hibernation. The Worker and Durable Object handlers run unchanged.
export function installRelayFixture() {
  const rooms = new Map();
  const packets = [];
  const attempts = [];
  const clients = [];
  const issues = [];
  let origin = 'https://app.test';
  const env = {
    ALLOWED_ORIGINS: origin,
    HANDSHAKES: { limit: async () => ({ success: true }) },
    ROOMS: {
      idFromName: channel => channel,
      get(channel) {
        if (!rooms.has(channel)) rooms.set(channel, {
          sockets: new Set(),
          acceptWebSocket(socket, tags) {
            socket.tags = tags;
            socket.ctx = this;
            this.sockets.add(socket);
          },
          getWebSockets(tag) { return [...this.sockets].filter(socket => !tag || socket.tags.includes(tag)); },
          setWebSocketAutoResponse() {},
        });
        return { fetch: (url, init) => new ScoreRoom(rooms.get(channel)).fetch(new Request(url, init)) };
      },
    },
  };

  class Socket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor(url, protocols) {
      if (!url) return;
      attempts.push({ url, protocols });
      clients.push(this);
      const request = new Request(url, { headers: { Upgrade: 'websocket', Origin: origin, 'Sec-WebSocket-Protocol': protocols.join(', ') } });
      worker.fetch(request, env).then(response => {
        if (!response.webSocket) {
          this.readyState = 3;
          this.onerror?.();
          return;
        }
        this.server = response.webSocket;
        if (this.readyState === 3) this.server.close();
        else this.server.browser = this;
      }).catch(error => issues.push(error));
    }

    serializeAttachment(value) { this.state = structuredClone(value); }
    deserializeAttachment() { return structuredClone(this.state); }

    send(data) {
      if (this.readyState !== 1) throw new Error('socket_closed');
      const frame = data instanceof Uint8Array ? data.slice().buffer : data;
      if (typeof frame !== 'string') packets.push(frame);
      setTimeout(() => {
        if (this.ctx) this.browser?.onmessage?.({ data: frame });
        else if (frame === 'ping') this.onmessage?.({ data: 'pong' });
        else if (this.server) new ScoreRoom(this.server.ctx).webSocketMessage(this.server, frame);
      }, 0);
    }

    close(code = 1000, reason = '') {
      if (this.readyState === 3) return;
      this.readyState = 3;
      if (this.ctx) {
        this.ctx.sockets.delete(this);
        setTimeout(() => {
          new ScoreRoom(this.ctx).webSocketClose(this);
          this.browser?.close(code, reason);
        }, 0);
      } else {
        this.onclose?.({ code, reason });
        if (this.server) setTimeout(() => this.server.close(), 0);
      }
    }
  }

  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('WebSocketPair', class { constructor() { const s = new Socket(); return [s, s]; } });
  vi.stubGlobal('WebSocketRequestResponsePair', class {});
  vi.stubGlobal('Response', class { constructor(body, init) { Object.assign(this, init); } });
  return { env, packets, attempts, clients, issues, rooms, setOrigin: value => { origin = value; } };
}
