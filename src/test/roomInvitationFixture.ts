import { vi } from 'vitest';
import { relayFragment } from '../features/multiplayer/relay/roomAccess';

export const testInvitation = { channel: 'a'.repeat(64), key: 'b'.repeat(64) };
export const testFragment = relayFragment(testInvitation);

export async function installRoomCrypto() {
  // The jsdom crypto object may lack SubtleCrypto. Use real Web Crypto for both sides.
  const moduleName = 'node:crypto';
  const { webcrypto } = await import(/* @vite-ignore */ moduleName);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubEnv('VITE_MULTIPLAYER_RELAY_URL', '');
}
