import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useInviteSite } from './inviteSite';

const PREVIEW = 'board-game-score-pad-v3test.vercel.app';
const query = '/?room=a%20b&resumeRoom=a%20b#relay=' + 'a'.repeat(64) + '.' + 'b'.repeat(64);
const url = `https://${PREVIEW}${query}`;

beforeEach(() => localStorage.clear());

it('sends guests of a preview host to the release with the whole invitation', () => {
  const { result } = renderHook(() => useInviteSite(url, PREVIEW));
  expect(result.current).toMatchObject({ canChoose: true, site: 'release', url: 'https://board-game-score-pad.vercel.app' + query });
});

it('switches to the preview and remembers the choice', () => {
  const first = renderHook(() => useInviteSite(url, PREVIEW));
  act(() => first.result.current.setSite('current'));
  expect(first.result.current.url).toBe(url);
  first.unmount();
  expect(renderHook(() => useInviteSite(url, PREVIEW)).result.current.url).toBe(url);
});

it.each(['board-game-score-pad.vercel.app', 'localhost'])('offers no choice and keeps the address on %s', hostname => {
  const own = `https://${hostname}${query}`;
  expect(renderHook(() => useInviteSite(own, hostname)).result.current).toMatchObject({ canChoose: false, url: own });
});

it('stays empty while the room has no invitation yet', () => {
  expect(renderHook(() => useInviteSite('', PREVIEW)).result.current.url).toBe('');
});
