import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createInvitationCheck, type Invitation } from './invitationCheck';
import { installRoomCrypto, testInvitation } from '../../test/roomInvitationFixture';

beforeEach(installRoomCrypto);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function side(host: boolean, room = 'room-1', route: Invitation['route'] = 'direct') {
  const send = vi.fn(), accept = vi.fn(), reject = vi.fn();
  const check = createInvitationCheck({ access: testInvitation, route }, room, host, { send, accept, reject });
  check.start();
  return {
    ...check, accept, reject, send,
    async next() {
      await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThan(0));
      return send.mock.calls.shift()![0];
    },
  };
}

it('requires a fresh proof on reconnection and never sends the invitation in the clear', async () => {
  const host = side(true), guest = side(false);
  const challenge = await host.next();
  guest.receive(challenge);
  const response = await guest.next();
  host.receive(response);
  const approval = await host.next();
  expect(host.accept).not.toHaveBeenCalled();
  guest.receive(approval);
  host.receive(await guest.next());
  expect(guest.accept).toHaveBeenCalledOnce();
  expect(host.accept).toHaveBeenCalledOnce();
  expect(JSON.stringify([challenge, response, approval])).not.toContain(testInvitation.key);

  const nextHost = side(true);
  expect(await nextHost.next()).not.toEqual(challenge);
  nextHost.receive(response);
  await vi.waitFor(() => expect(nextHost.reject).toHaveBeenCalledOnce());
  expect(nextHost.accept).not.toHaveBeenCalled();
  const nextGuest = side(false);
  nextGuest.receive(challenge);
  await nextGuest.next();
  nextGuest.receive(approval);
  await vi.waitFor(() => expect(nextGuest.reject).toHaveBeenCalledOnce());
  expect(nextGuest.accept).not.toHaveBeenCalled();
});

it.each([['room-2', 'direct'], ['room-1', 'relay']] as const)('binds proofs to the room and transport (%s, %s)', async (room, route) => {
  const host = side(true);
  const guest = side(false, room, route);
  guest.receive(await host.next());
  host.receive(await guest.next());
  await vi.waitFor(() => expect(host.reject).toHaveBeenCalledOnce());
  expect(host.accept).not.toHaveBeenCalled();
  expect(host.send.mock.calls).toHaveLength(0);
});

it('ignores an in-flight verification result after the connection is stopped', async () => {
  const host = side(true), guest = side(false);
  guest.receive(await host.next());
  host.receive(await guest.next());
  host.cancel();
  await new Promise(resolve => setTimeout(resolve, 25));
  expect(host.send.mock.calls).toHaveLength(0);
  expect(host.reject).not.toHaveBeenCalled();
  expect(host.accept).not.toHaveBeenCalled();
});
