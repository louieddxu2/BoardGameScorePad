import type { Player } from '../types';

export const MAX_SEATS = 20;
export const MAX_SOLO_OPPONENTS = MAX_SEATS - 1;

export const soloOpponentCount = (count = 0) =>
    Number.isFinite(count) ? Math.min(MAX_SOLO_OPPONENTS, Math.max(0, Math.trunc(count))) : 0;


/**
 * A game's `players` are its scoring seats. Some may be virtual opponents, so seats and people differ:
 * - colors, turn order, scores and winners work on every seat;
 * - player counts, statistics, recommendations and saved players work on people only.
 */
type Seat = Pick<Player, 'isVirtual'>;

/** A number of people. Its own type, so a seat count (`players.length`) cannot be passed by mistake. */
export type HumanCount = number & { readonly __unit: 'people' };

export const getHumans = <T extends Seat>(seats: readonly T[]): T[] => seats.filter(seat => !seat.isVirtual);

export const countHumans = (seats: readonly Seat[]): HumanCount => getHumans(seats).length as HumanCount;

/** For a count the user picks before any seat exists. With seats at hand, use `countHumans`. */
export const toHumanCount = (count: number): HumanCount => count as HumanCount;

const OPPONENT_PREFIX = '🤖 ';

export const opponentName = (label: string | number): string => OPPONENT_PREFIX + label;

/** Render the seat type independently of the editable name, including older prefixed names. */
export function seatDisplayName(seat: Pick<Player, 'name' | 'isVirtual'>): string {
    if (!seat.isVirtual) return seat.name;
    const label = seat.name.trim().replace(/^(?:🤖\uFE0F?\s*)+/u, '');
    return label ? opponentName(label) : '🤖';
}

/** The lowest number no other opponent's name shows. */
export const nextOpponentNumber = (seats: readonly Pick<Player, 'isVirtual' | 'name'>[]): number => {
    const used = new Set(seats.filter(seat => seat.isVirtual).map(seatDisplayName));
    let number = 1;
    while (used.has(opponentName(number))) number += 1;
    return number;
};

/** Who sat at a virtual seat before only matters while the game can still be changed. */
export const toHistoryPlayers = (players: Player[]): Player[] =>
    players.map(({ humanIdentity: _previous, ...player }) => player);
