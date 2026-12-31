import type { MultiplayerRoomRecord } from '../../../types';

export type RelayAccess = NonNullable<MultiplayerRoomRecord['localRelay']>;
export type RoomRoutes = {
  direct: number;
  turn: number;
  webRtc: number;
  relay: number;
  directReady: boolean;
  relayReady: boolean;
  relayEnabled: boolean;
};

export const getRelayEndpoint = (value: string | undefined = import.meta.env.VITE_MULTIPLAYER_RELAY_URL) => {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return;
    if (url.protocol === 'wss:' || (url.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      return url.origin;
    }
  } catch { /* A misconfigured relay must not prevent a direct connection. */ }
};

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));

export const digestSecret = async (value: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));

export function hasInvitation(access?: RelayAccess): access is RelayAccess {
  return !!access && [access.channel, access.key].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
}

// Every room needs an invitation, even when the optional relay is disabled.
// Failure to create one must abort opening the room.
export async function createRelayAccess(): Promise<RelayAccess> {
  const owner = random();
  return { channel: await digestSecret(owner), key: random(), owner };
}

// Fragments do not go to the web server. The owner's proof never goes into an invite.
export const relayFragment = (access?: RelayAccess) =>
  access ? '#relay=' + access.channel + '.' + access.key : '';

export const parseRelayFragment = (hash: string): RelayAccess | undefined => {
  const match = /^#relay=([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(hash);
  if (match) return { channel: match[1], key: match[2] };
};
