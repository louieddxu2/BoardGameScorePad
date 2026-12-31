import type { P2PDataConnection } from './p2pHandshakeSync';

type Route = 'direct' | 'turn' | 'webRtc';
const routeFor = (local?: string | null, remote?: string | null): Route => {
  if (local === 'relay' || remote === 'relay') return 'turn';
  return local && remote ? 'direct' : 'webRtc';
};

// An open PeerJS channel can itself be relayed by TURN. Use only the selected
// candidate types, never IP addresses, and avoid guessing if stats are hidden.
async function readRoute(pc: RTCPeerConnection): Promise<Route> {
  const pair = pc.sctp?.transport?.iceTransport?.getSelectedCandidatePair?.();
  if (pair) return routeFor(pair.local?.type, pair.remote?.type);
  const stats = await pc.getStats();
  for (const entry of stats.values()) {
    if (entry.type !== 'transport' || !entry.selectedCandidatePairId) continue;
    const selected = stats.get(entry.selectedCandidatePairId);
    return routeFor(stats.get(selected?.localCandidateId)?.candidateType, stats.get(selected?.remoteCandidateId)?.candidateType);
  }
  return 'webRtc';
}

export function trackWebRtcRoutes(onChange: () => void) {
  const entries = new Map<P2PDataConnection, { route: Route; dispose: () => void }>();
  function remove(connection: P2PDataConnection) {
    entries.get(connection)?.dispose();
    entries.delete(connection);
  }

  return {
    add(connection: P2PDataConnection) {
      const pc = connection.peerConnection;
      if (!pc) return;
      remove(connection);
      const ice = pc.sctp?.transport?.iceTransport;
      let revision = 0;
      const refresh = () => {
        const current = ++revision;
        void readRoute(pc).catch(() => 'webRtc' as const).then(route => {
          const entry = entries.get(connection);
          if (current !== revision || !entry || entry.route === route) return;
          entry.route = route;
          onChange();
        });
      };
      const dispose = () => {
        ++revision;
        ice?.removeEventListener('selectedcandidatepairchange', refresh);
        pc.removeEventListener('iceconnectionstatechange', refresh);
      };
      entries.set(connection, { route: 'webRtc', dispose });
      ice?.addEventListener('selectedcandidatepairchange', refresh);
      pc.addEventListener('iceconnectionstatechange', refresh);
      refresh();
    },
    counts(total: number) {
      let direct = 0, turn = 0;
      for (const [connection, entry] of entries) {
        if (!connection.open) continue;
        if (entry.route === 'direct') direct++;
        if (entry.route === 'turn') turn++;
      }
      return { direct, turn, webRtc: Math.max(0, total - direct - turn) };
    },
    remove,
    clear() { for (const connection of entries.keys()) remove(connection); },
  };
}
