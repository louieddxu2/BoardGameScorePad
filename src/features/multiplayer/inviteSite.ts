import { useState } from 'react';

const RELEASE_ORIGIN = 'https://board-game-score-pad.vercel.app';
const STORAGE_KEY = 'multiplayer_invite_site';

type InviteSite = 'release' | 'current';

/** The preview deployments of this app, such as V3test. */
const isPreviewSite = (hostname: string) =>
  hostname.startsWith('board-game-score-pad-') && hostname.endsWith('.vercel.app');

const readSite = (): InviteSite => {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'current' ? 'current' : 'release';
  } catch {
    return 'release';
  }
};

/** A host on a preview site can send guests to the released app. Both sites reach the same room. */
export function useInviteSite(joinUrl: string, hostname = window.location.hostname) {
  const [site, setSite] = useState(readSite);
  const canChoose = isPreviewSite(hostname);
  let url = joinUrl;
  if (joinUrl && canChoose && site === 'release') {
    const { pathname, search, hash } = new URL(joinUrl);
    url = RELEASE_ORIGIN + pathname + search + hash;
  }
  return {
    site, canChoose, url,
    setSite: (next: InviteSite) => {
      setSite(next);
      try { localStorage.setItem(STORAGE_KEY, next); } catch { /* The choice then lasts until the window closes. */ }
    },
  };
}
