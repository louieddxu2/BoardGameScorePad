import { describe, expect, it } from 'vitest';
import { getSavedPlayerId, getTimeSlot, isPlaceholderPlayerId, isUnfilledPlayer } from './playContext';

describe('player identity rules', () => {
    it('recognizes current and legacy placeholder IDs', () => {
        expect(['player_1', 'slot_2', 'sys_player_3', 'sys_4'].every(isPlaceholderPlayerId)).toBe(true);
        expect(isPlaceholderPlayerId('a1b2c3d4')).toBe(false);
    });

    it('treats only untouched seats as unfilled', () => {
        expect(isUnfilledPlayer({ id: 'player_1', name: '玩家 1' })).toBe(true);
        expect(isUnfilledPlayer({ id: 'player_2', name: 'Player2' })).toBe(true);
        expect(isUnfilledPlayer({ id: 'sys_3', name: 'Player 3' })).toBe(true); // legacy sys_ IDs count as placeholders
        expect(isUnfilledPlayer({ id: 'player_1', name: 'Amy' })).toBe(false);
        expect(isUnfilledPlayer({ id: 'player_1', name: '玩家 1', linkedPlayerId: 'saved' })).toBe(false);
        expect(isUnfilledPlayer({ id: 'saved-player', name: '玩家 1' })).toBe(false);
    });

    it('resolves the saved player a seat refers to', () => {
        expect(getSavedPlayerId({ id: 'player_1', name: 'Amy', linkedPlayerId: 'saved' })).toBe('saved');
        expect(getSavedPlayerId({ id: 'saved-player', name: 'Amy' })).toBe('saved-player');
        expect(getSavedPlayerId({ id: 'player_1', name: 'Amy' })).toBeUndefined();
    });
});

describe('getTimeSlot', () => {
    it.each([[0, 0, '00-03'], [9, 3, '09-12'], [23, 7, '21-24']])('puts %i:00 in slot %i (%s)', (hour, index, name) => {
        const timestamp = new Date(2026, 0, 1, hour, 30).getTime();
        expect(getTimeSlot(timestamp)).toEqual({ index, id: `timeslot_${index}`, name });
    });
});
