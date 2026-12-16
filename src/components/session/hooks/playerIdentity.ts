import { Player } from '../../../types';
import { opponentName } from '../../../utils/playerSeats';

export const resolveManualIdentityFlag = (
  currentPlayer: Player,
  finalName: string,
  finalLinkedId: string | undefined,
  wasExplicitlySelected: boolean
): boolean => {
  if (!finalName) return false;

  return currentPlayer.name !== finalName
    || currentPlayer.linkedPlayerId !== finalLinkedId
    || wasExplicitlySelected
    || !!currentPlayer.isIdentityManuallySet;
};

/** Switch a seat between a person and a virtual opponent. The person stays on the seat, so leaving and resuming can still restore them. */
export function toggleVirtualIdentity(player: Player, draft: string, defaultName: string, opponentNumber: number): Partial<Player> {
  if (player.isVirtual) {
    const identity = player.humanIdentity?.name ? player.humanIdentity : { name: defaultName };
    return {
      name: identity.name,
      linkedPlayerId: identity.linkedPlayerId,
      isIdentityManuallySet: !!identity.isIdentityManuallySet,
      isVirtual: false,
      humanIdentity: undefined,
    };
  }

  const name = draft.trim();
  const renamed = name !== player.name;
  const linkedPlayerId = renamed ? undefined : player.linkedPlayerId;
  const isIdentityManuallySet = renamed || !!player.isIdentityManuallySet;
  return {
    isVirtual: true,
    humanIdentity: { name, linkedPlayerId, isIdentityManuallySet },
    name: opponentName(isIdentityManuallySet && !linkedPlayerId && name ? name : opponentNumber),
    linkedPlayerId: undefined,
    isIdentityManuallySet: false,
  };
}
