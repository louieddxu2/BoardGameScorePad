import type { Player } from '../types';

type PlayerIdentity = Pick<Player, 'id' | 'name' | 'linkedPlayerId'>;

/** IDs the app gives seats nobody picked a saved player for: player_ (current), slot_ and sys_ (legacy). */
export const isPlaceholderPlayerId = (id: string): boolean =>
    id.startsWith('player_') || id.startsWith('slot_') || id.startsWith('sys_');

/** The generated seat name in either language, such as "玩家 1" or "Player2". */
export const isDefaultPlayerName = (name: string): boolean => /^(玩家|Player)\s?\d+$/.test(name);

/** A seat left as generated: placeholder ID, default name and no linked saved player. */
export const isUnfilledPlayer = (player: PlayerIdentity): boolean =>
    isPlaceholderPlayerId(player.id) && isDefaultPlayerName(player.name) && !player.linkedPlayerId;

/** The saved player a seat refers to, if any; placeholder IDs never name one. */
export const getSavedPlayerId = (player: PlayerIdentity): string | undefined =>
    player.linkedPlayerId || (isPlaceholderPlayerId(player.id) ? undefined : player.id);

/** The 3-hour slot (0-7) a time falls in, with its saved-list ID and label such as "09-12". */
export function getTimeSlot(timestamp: number) {
    const index = Math.floor(new Date(timestamp).getHours() / 3);
    const hour = (value: number) => String(value).padStart(2, '0');
    return { index, id: `timeslot_${index}`, name: `${hour(index * 3)}-${hour((index + 1) * 3)}` };
}
