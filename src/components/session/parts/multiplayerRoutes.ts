import type { useSessionTranslation } from '../../../i18n/session';
import type { RoomRoutes } from '../../../features/multiplayer/relay/roomAccess';

export const describeRoutes = (
  t: ReturnType<typeof useSessionTranslation>['t'], routes: RoomRoutes | undefined, host: boolean,
) => {
  if (!routes) return '';
  const { direct, turn, webRtc, relay } = routes;
  if (!host) {
    if (relay) return t('multiplayer_relay');
    if (turn) return t('multiplayer_turn');
    if (direct) return t('multiplayer_direct');
    return webRtc ? t('multiplayer_webrtc') : '';
  }
  return [
    direct > 0 && t('multiplayer_direct_count', { count: direct }),
    turn > 0 && t('multiplayer_turn_count', { count: turn }),
    webRtc > 0 && t('multiplayer_webrtc_count', { count: webRtc }),
    relay > 0 && t('multiplayer_relay_count', { count: relay }),
  ].filter(Boolean).join(' · ');
};
