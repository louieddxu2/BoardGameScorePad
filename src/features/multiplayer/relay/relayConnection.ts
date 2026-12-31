import { util } from 'peerjs';
import type { P2PDataConnection } from '../p2pHandshakeSync';

const encoder = new TextEncoder();
const MAX_QUEUED = 256;
export const MAX_FRAME = 1024 * 1024;
export const importRoomKey = (hex: string) => crypto.subtle.importKey(
  'raw', Uint8Array.from(hex.match(/../g)!, pair => parseInt(pair, 16)), 'AES-GCM', false, ['encrypt', 'decrypt'],
);

/**
 * One ordered, encrypted data channel per participant. Only its random routing ID
 * and the IV are sent in clear. Bind each packet to its direction, connection
 * and position so a replay or a misrouted packet cannot become a score event.
 */
export class RelayConnection implements P2PDataConnection {
  open = false;
  private closed = false;
  private events = new Map<string, (value?: unknown) => void>();
  private sendQueue = Promise.resolve();
  private receiveQueue = Promise.resolve();
  private sending = 0;
  private receiving = 0;
  private sent = 0;
  private received = 0;
  private lastSeen = Date.now();

  constructor(
    readonly peer: string,
    private readonly isHost: boolean,
    private readonly key: CryptoKey,
    private readonly socket: WebSocket,
    private readonly release: () => void,
  ) {}

  on(event: 'open' | 'close' | 'error' | 'data', callback: (value?: unknown) => void) {
    this.events.set(event, callback);
  }

  start() {
    // Only announce an open link after the *other app* has answered. A socket
    // to a sleeping host's relay alone is not a connection to the score sheet.
    this.send({ type: 'relay:ready' });
  }

  heartbeat() {
    if (Date.now() - this.lastSeen > 45_000) this.close();
    else if (!this.isHost && this.open) this.send({ type: 'relay:ping' });
  }

  private context(fromHost: boolean, index: number) {
    return encoder.encode(this.peer + (fromHost ? ':host:' : ':guest:') + index);
  }

  send(message: unknown) {
    if (this.closed || this.sending >= MAX_QUEUED || this.socket.bufferedAmount > 4 * MAX_FRAME) {
      this.close();
      throw new Error('relay_unavailable');
    }
    const bytes = util.pack(message as Parameters<typeof util.pack>[0]);
    const index = this.sent++;
    this.sending++;
    this.sendQueue = this.sendQueue.then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const packed = await bytes;
      if (!(packed instanceof ArrayBuffer) || packed.byteLength > MAX_FRAME - 60) throw new Error('relay_invalid_packet');
      const cipher = await crypto.subtle.encrypt({
        name: 'AES-GCM', iv, additionalData: this.context(this.isHost, index),
      }, this.key, packed);
      const frame = new Uint8Array(44 + cipher.byteLength);
      frame.set(encoder.encode(this.peer));
      frame.set(iv, 32);
      frame.set(new Uint8Array(cipher), 44);
      this.socket.send(frame);
    }).catch(() => this.close()).finally(() => { this.sending--; });
  }

  receive(frame: ArrayBuffer) {
    if (this.closed) return;
    if (this.receiving >= MAX_QUEUED || frame.byteLength > MAX_FRAME) return this.close();
    this.receiving++;
    this.receiveQueue = this.receiveQueue.then(async () => {
      if (this.closed) return;
      const plain = await crypto.subtle.decrypt({
        name: 'AES-GCM', iv: new Uint8Array(frame, 32, 12), additionalData: this.context(!this.isHost, this.received++),
      }, this.key, new Uint8Array(frame, 44));
      if (this.closed) return;
      const message = util.unpack(plain) as { type?: string; ids?: unknown; metas?: unknown };
      if (!message || typeof message.type !== 'string') return this.close();
      // A ScorePad room publishes one sheet, always from the host. Check this
      // before the shared handshake allocates chunk caches or starts a transfer.
      if (this.isHost && (message.type === 'ITEM_START' || message.type === 'ITEM_CHUNK')) return this.close();
      if (message.type === 'REQUEST_ITEMS' && (!Array.isArray(message.ids) || message.ids.length > 1)) return this.close();
      if ((message.type === 'HELLO' || message.type === 'MY_METAS') &&
          (!Array.isArray(message.metas) || message.metas.length > 1)) return this.close();
      this.lastSeen = Date.now();
      if (!this.open) {
        if (message?.type !== 'relay:ready') return this.close();
        this.open = true;
        this.events.get('open')?.();
      } else if (message?.type === 'relay:ping' && this.isHost) {
        this.send({ type: 'relay:pong' });
      } else if (message?.type !== 'relay:pong') {
        this.events.get('data')?.(message);
      }
    }).catch(() => this.close()).finally(() => { this.receiving--; });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.release();
    this.events.get('close')?.();
  }

  // Completion ACKs and leave events are queued immediately before stop().
  flush() { return this.sendQueue; }
}
