import { it, expect, vi } from 'vitest';
import type { P2PDataConnection } from './p2pHandshakeSync';
import { trackWebRtcRoutes } from './webRtcRoute';

it('reports the selected pair, updates after a switch and removes listeners when closed', async () => {
  const notify = vi.fn();
  const routes = trackWebRtcRoutes(notify);
  const ice = Object.assign(new EventTarget(), {
    getSelectedCandidatePair: vi.fn(() => ({ local: { type: 'host' }, remote: { type: 'srflx' } })),
  });
  const connection = {
    open: true,
    peerConnection: Object.assign(new EventTarget(), { sctp: { transport: { iceTransport: ice } } }),
  } as unknown as P2PDataConnection;
  routes.add(connection);
  await vi.waitFor(() => expect(routes.counts(1)).toEqual({ direct: 1, turn: 0, webRtc: 0 }));
  ice.getSelectedCandidatePair.mockReturnValue({ local: { type: 'host' }, remote: { type: 'relay' } });
  ice.dispatchEvent(new Event('selectedcandidatepairchange'));
  await vi.waitFor(() => expect(routes.counts(1)).toEqual({ direct: 0, turn: 1, webRtc: 0 }));
  routes.remove(connection);
  ice.dispatchEvent(new Event('selectedcandidatepairchange'));
  expect(ice.getSelectedCandidatePair).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledTimes(2);
});

it('uses the selected stats pair only and falls back to WebRTC if the browser hides it', async () => {
  const routes = trackWebRtcRoutes(vi.fn());
  const stats = new Map<string, unknown>([
    ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
    ['pair', { type: 'candidate-pair', localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['l', { candidateType: 'relay' }], ['r', { candidateType: 'host' }],
  ]);
  const pc = Object.assign(new EventTarget(), { getStats: vi.fn().mockResolvedValue(stats) });
  routes.add({ open: true, peerConnection: pc } as unknown as P2PDataConnection);
  await vi.waitFor(() => expect(routes.counts(1).turn).toBe(1));
  pc.getStats.mockRejectedValue(new Error('unsupported'));
  pc.dispatchEvent(new Event('iceconnectionstatechange'));
  await vi.waitFor(() => expect(routes.counts(1).webRtc).toBe(1));
  routes.clear();
  expect(routes.counts(0)).toEqual({ direct: 0, turn: 0, webRtc: 0 });
});
