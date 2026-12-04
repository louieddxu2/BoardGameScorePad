import { useEffect } from 'react';
import { useToast } from '../../../hooks/useToast';
import { useSessionTranslation } from '../../../i18n/session';
import { subscribeToInputNotApplied } from '../../../features/multiplayer/multiplayerInputEvents';

/** Tells a participant when the host refused an entry, so it does not just vanish from the sheet. */
export function useMultiplayerInputNotice(roomId: string | undefined) {
  const { showToast } = useToast();
  const { t } = useSessionTranslation();
  useEffect(() => {
    if (!roomId) return undefined;
    return subscribeToInputNotApplied(rejectedRoomId => {
      if (rejectedRoomId === roomId) showToast({ message: t('toast_multiplayer_input_not_applied'), type: 'warning' });
    });
  }, [roomId, showToast, t]);
}
