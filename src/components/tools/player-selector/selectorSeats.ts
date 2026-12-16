import { Player } from '../../../types';
import { SelectorPlayer } from './types';
import { findSelectorSessionPlayer } from './selectorCandidates';

/**
 * Seats the selected people in the given order and marks the starter. People who already had a seat keep
 * their scores; virtual opponents keep their places, names and scores.
 */
export function applySelectedSeats(seats: Player[], selected: SelectorPlayer[], starterPlayerId: string | null): Player[] {
    const existingById = new Map(seats.map(player => [player.id, player]));
    const usedExistingIds = new Set(selected.map(player => player.sessionPlayerId).filter(id => id !== undefined));

    const people = selected.map((sp): Player => {
        const existingPlayer = (sp.sessionPlayerId ? existingById.get(sp.sessionPlayerId) : undefined)
            ?? findSelectorSessionPlayer(seats, {
                sessionPlayerId: sp.id,
                linkedPlayerId: sp.linkedPlayerId,
                name: sp.text,
            }, usedExistingIds);

        const isStarter = sp.id === starterPlayerId;

        if (existingPlayer) {
            usedExistingIds.add(existingPlayer.id);
            const keepSessionColor = existingPlayer.isColorManuallySet && !sp.isColorManuallySet;
            return {
                ...existingPlayer,
                color: keepSessionColor ? existingPlayer.color : sp.color,
                isStarter,
                isIdentityManuallySet: true,
                isColorManuallySet: sp.isColorManuallySet || existingPlayer.isColorManuallySet || false
            };
        }
        // 新鎖定加入的玩家 (使用唯一的座位 sp.id 作為計分板唯一 ID)
        return {
            id: sp.id,
            name: sp.text,
            color: sp.color,
            scores: {},
            totalScore: 0,
            isStarter,
            linkedPlayerId: sp.linkedPlayerId,
            isIdentityManuallySet: true,
            isColorManuallySet: sp.isColorManuallySet || false
        };
    });

    const updated = seats.flatMap(seat => seat.isVirtual ? [{ ...seat, isStarter: false }] : people.splice(0, 1));
    return [...updated, ...people];
}
