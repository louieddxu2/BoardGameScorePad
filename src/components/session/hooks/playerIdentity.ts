import { Player } from '../../../types';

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

export type HumanIdentity = Pick<Player, 'name' | 'linkedPlayerId' | 'isIdentityManuallySet'>;

export function toggleVirtualIdentity(player: Player, draft: string, previous: HumanIdentity | undefined,
  defaultName: string, opponentNumber: number) {
  if (player.isVirtual) {
    const identity = previous?.name ? previous : {
      name: defaultName, linkedPlayerId: undefined, isIdentityManuallySet: false,
    };
    return { updates: { ...identity, isVirtual: false }, previous: undefined };
  }

  const name = draft.trim();
  const renamed = name !== player.name;
  const linkedPlayerId = renamed ? undefined : player.linkedPlayerId;
  const manual = renamed || !!player.isIdentityManuallySet;
  return {
    previous: { name, linkedPlayerId, isIdentityManuallySet: manual },
    updates: {
      isVirtual: true,
      name: '🤖 ' + (manual && !linkedPlayerId && name ? name : opponentNumber),
      linkedPlayerId: undefined,
      isIdentityManuallySet: false,
    },
  };
}
