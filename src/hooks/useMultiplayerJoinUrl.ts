import { useCallback } from 'react';
import type { ScorePadWindow } from './multiplayerRoomLifecycleTypes';
import {
  MULTIPLAYER_UPDATE_ROOM_QUERY_PARAM,
  clearPendingMultiplayerRoomJoin,
  rememberPendingMultiplayerRoomJoin,
} from '../features/multiplayer/multiplayerJoinResume';

export function useMultiplayerJoinUrl() {
  const clearRoomUrlQuery = useCallback(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('room') && !url.searchParams.has(MULTIPLAYER_UPDATE_ROOM_QUERY_PARAM)) return;
    if (url.hash.startsWith('#relay=')) url.hash = '';
    url.searchParams.delete('room');
    url.searchParams.delete(MULTIPLAYER_UPDATE_ROOM_QUERY_PARAM);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const rememberPendingRoomJoin = useCallback((roomId: string, hash = '') => {
    try {
      rememberPendingMultiplayerRoomJoin(sessionStorage, roomId, Date.now(), hash);
      (window as ScorePadWindow).__boardGameScorePadMultiplayerJoinRoomId = roomId;
    } catch {
      // Storage can be unavailable in private or embedded browser contexts.
    }
  }, []);

  const clearPendingRoomJoin = useCallback(() => {
    try {
      clearPendingMultiplayerRoomJoin(sessionStorage);
      delete (window as ScorePadWindow).__boardGameScorePadMultiplayerJoinRoomId;
    } catch {
      // Storage can be unavailable in private or embedded browser contexts.
    }
  }, []);

  return { clearRoomUrlQuery, rememberPendingRoomJoin, clearPendingRoomJoin };
}
