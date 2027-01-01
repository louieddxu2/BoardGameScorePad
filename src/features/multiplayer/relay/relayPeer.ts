import type { P2PPeer, P2PPeerConstructor } from '../p2pHandshakeSync';
import { digestSecret, type RelayAccess } from './roomAccess';
import { importRoomKey, RelayConnection } from './relayConnection';

const decoder = new TextDecoder();

/** Expose the same connection events as PeerJS. The relay does not implement
 * the game protocol or decide who can edit a score. */
export const createRelayPeer = (endpoint: string, access: RelayAccess, ownsRoom?: () => boolean | Promise<boolean>): P2PPeerConstructor =>
  class RelayPeer implements P2PPeer {
    destroyed = false;
    private events = new Map<string, (value?: unknown) => void>();
    private links = new Map<string, RelayConnection>();
    private socket?: WebSocket;
    private opening = window.setTimeout(() => this.fail(), 7_000);
    private heartbeat?: number;
    private waiting = false;

    constructor(private readonly hostId?: string) {
      void this.start().catch(() => this.fail());
    }

    on(event: 'open' | 'connection' | 'error', callback: (value?: unknown) => void) {
      this.events.set(event, callback);
    }

    private fail(replaced = false) {
      if (this.destroyed) return;
      this.events.get('error')?.(replaced ? { type: 'host-replaced' } : new Error('relay_disconnected'));
      this.destroy();
    }

    private async start() {
      if (!!this.hostId !== !!access.owner) throw new Error('relay_wrong_role');
      const [key, proof] = await Promise.all([importRoomKey(access.key), digestSecret(access.key)]);
      // A suspended predecessor may wake with a pending retry. Do not let
      // that socket evict the new tab before the database observer runs.
      if (this.hostId && ownsRoom && !await ownsRoom()) return this.fail(true);
      if (this.destroyed) return;
      const roleProof = access.owner ? proof + '.' + access.owner : proof;
      const socket = new WebSocket(endpoint + '/v1/' + access.channel, ['scorepad-v1', roleProof]);
      this.socket = socket;
      socket.binaryType = 'arraybuffer';
      socket.onerror = () => this.fail();
      // A newer host tab owns the room. Retrying would evict it in turn.
      socket.onclose = event => this.fail(!!this.hostId && event.code === 4001);
      socket.onmessage = ({ data }) => {
        if (this.destroyed) return;
        if (typeof data !== 'string') {
          if (!(data instanceof ArrayBuffer) || data.byteLength < 60) return this.fail();
          this.links.get(decoder.decode(new Uint8Array(data, 0, 32)))?.receive(data);
          return;
        }
        if (data === 'pong') {
          this.waiting = false;
          return;
        }
        if (data === 'ready' && this.hostId) {
          this.ready();
          this.events.get('open')?.(this.hostId);
          return;
        }
        const match = /^(open|close):([a-f0-9]{32})$/.exec(data);
        if (!match) return this.fail();
        const id = match[2];
        if (match[1] === 'close') {
          this.links.get(id)?.close();
          return;
        }
        if (this.links.has(id) || (!this.hostId && this.links.size)) return this.fail();
        const link = new RelayConnection(id, !!this.hostId, key, socket, () => {
          this.links.delete(id);
          if (this.destroyed) return;
          void link.flush().then(() => {
            if (socket.readyState !== WebSocket.OPEN) return;
            if (this.hostId) socket.send('close:' + id);
            else socket.close();
          });
        });
        this.links.set(id, link);
        if (this.hostId) this.events.get('connection')?.(link);
        else {
          this.ready();
          this.events.get('open')?.();
        }
        link.start();
      };
    }

    private ready() {
      window.clearTimeout(this.opening);
      // 'ping' is answered by the hibernation API. A separate, encrypted
      // application heartbeat detects an unresponsive host on an open socket.
      this.heartbeat = window.setInterval(() => {
        if (this.waiting || this.socket?.readyState !== WebSocket.OPEN) return this.fail();
        this.waiting = true;
        this.socket.send('ping');
        for (const link of this.links.values()) link.heartbeat();
      }, 20_000);
    }

    connect() {
      const link = this.links.values().next().value;
      if (!link || this.hostId) throw new Error('relay_not_ready');
      return link;
    }

    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      window.clearTimeout(this.opening);
      window.clearInterval(this.heartbeat);
      const pending = Array.from(this.links.values(), link => link.flush());
      for (const link of this.links.values()) link.close();
      this.events.clear();
      void Promise.allSettled(pending).then(() => this.socket?.close());
    }
  };
