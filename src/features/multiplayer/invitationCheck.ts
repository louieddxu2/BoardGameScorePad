import type { RelayAccess } from './relay/roomAccess';

const encoder = new TextEncoder();
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, value => parseInt(value, 16));
const hex = (buffer: Uint8Array) => Array.from(buffer, value => value.toString(16).padStart(2, '0')).join('');
const nonce = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const valid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export type Invitation = {
  access: Pick<RelayAccess, 'channel' | 'key'>;
  route: 'direct' | 'relay';
};

// Keep the signing key separate from the AES key and bind it to the room and route.
async function deriveSigningKey({ access, route }: Invitation, roomId: string) {
  const material = await crypto.subtle.importKey('raw', bytes(access.key), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: bytes(access.channel),
    info: encoder.encode(JSON.stringify(['scorepad-invite-v1', roomId, route])),
  }, material, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}

/**
 * Mutual proof of invitation possession before HELLO. Fresh nonces belong to
 * this connection, and the two proofs have different sender roles. The final
 * ready message keeps application data behind both asynchronous verifications.
 */
export function createInvitationCheck(invite: Invitation, roomId: string, host: boolean, actions: {
  directHeartbeat?: boolean;
  send: (message: unknown) => void;
  accept: () => void;
  reject: () => void;
}) {
  type Stage = 'idle' | 'challenge' | 'guest' | 'host' | 'ready' | 'busy' | 'done';
  let state: Stage = 'idle';
  let hostNonce = '', guestNonce = '';
  let key: CryptoKey | undefined;
  let heartbeat = false;
  const capabilities = actions.directHeartbeat ? { heartbeat: true } : {};
  const payload = (role: 'host' | 'guest') => encoder.encode(role + ':' + hostNonce + ':' + guestNonce);
  const sign = async (secret: CryptoKey, role: 'host' | 'guest') =>
    hex(new Uint8Array(await crypto.subtle.sign('HMAC', secret, payload(role))));

  const reject = () => {
    if (state === 'done') return;
    state = 'done';
    actions.reject();
  };
  const send = (next: Stage, message: unknown) => {
    if (state === 'done') return;
    state = next;
    actions.send(message);
  };
  const accept = () => {
    if (state === 'done') return;
    state = 'done';
    actions.accept();
  };

  async function handle(message: unknown) {
    const packet = message as { type?: string; nonce?: string; proof?: string; heartbeat?: boolean } | null;
    if (state === 'challenge' && packet?.type === 'invite:challenge' && valid(packet.nonce)) {
      state = 'busy';
      heartbeat = !!actions.directHeartbeat && packet.heartbeat === true;
      hostNonce = packet.nonce;
      guestNonce = nonce();
      key = await deriveSigningKey(invite, roomId);
      send('host', { type: 'invite:guest', nonce: guestNonce, ...capabilities, proof: await sign(key, 'guest') });
    } else if (state === 'guest' && packet?.type === 'invite:guest' && valid(packet.nonce) && valid(packet.proof)) {
      state = 'busy';
      heartbeat = !!actions.directHeartbeat && packet.heartbeat === true;
      guestNonce = packet.nonce;
      key = await deriveSigningKey(invite, roomId);
      if (!await crypto.subtle.verify('HMAC', key, bytes(packet.proof), payload('guest'))) return reject();
      send('ready', { type: 'invite:host', proof: await sign(key, 'host') });
    } else if (state === 'host' && packet?.type === 'invite:host' && valid(packet.proof) && key) {
      state = 'busy';
      if (!await crypto.subtle.verify('HMAC', key, bytes(packet.proof), payload('host'))) return reject();
      send('busy', { type: 'invite:ready' });
      accept();
    } else if (state === 'ready' && packet?.type === 'invite:ready') {
      accept();
    } else reject();
  }

  return {
    get heartbeat() { return heartbeat; },
    start() {
      if (state !== 'idle') return;
      try {
        if (!host) state = 'challenge';
        else {
          hostNonce = nonce();
          send('guest', { type: 'invite:challenge', nonce: hostNonce, ...capabilities });
        }
      } catch { reject(); }
    },
    receive(message: unknown) { void handle(message).catch(reject); },
    cancel() { state = 'done'; },
  };
}
