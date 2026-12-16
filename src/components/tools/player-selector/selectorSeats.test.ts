import { expect, it } from 'vitest';
import type { Player } from '../../../types';
import type { SelectorPlayer } from './types';
import { getManualSessionPlayerCandidates } from './selectorCandidates';
import { getInitialSelectorColor } from './selectorHitTest';
import { applySelectedSeats } from './selectorSeats';

const seat = (id: string, name: string, changes: Partial<Player> = {}): Player =>
    ({ id, name, color: 'red', scores: {}, totalScore: 0, ...changes });
const pick = (id: string, text: string, changes: Partial<SelectorPlayer> = {}) =>
    ({ id, text, color: 'green', x: 0, y: 0, state: 'READY', ...changes }) as SelectorPlayer;

const bot = seat('player_2', 'Automa', {
    isVirtual: true, isStarter: true, isIdentityManuallySet: true, color: 'blue', totalScore: 42,
});

it('keeps virtual opponents and their scores when people are picked', () => {
    const seats = [seat('player_1', 'Alice', { totalScore: 7 }), bot, seat('player_3', 'Bob', { totalScore: 9 })];
    const result = applySelectedSeats(seats, [pick('b', 'Bob'), pick('a', 'Alice')], 'a');
    expect(result.map(p => [p.name, p.totalScore, !!p.isVirtual, p.isStarter])).toEqual([
        ['Bob', 9, false, false], ['Automa', 42, true, false], ['Alice', 7, false, true],
    ]);
});

it('never seats a person on an opponent with the same name', () => {
    const result = applySelectedSeats([seat('player_1', 'Player 1'), bot], [pick('new', 'Automa')], 'new');
    expect(result.map(p => [p.id, !!p.isVirtual])).toEqual([['new', false], ['player_2', true]]);
    expect(getManualSessionPlayerCandidates([bot])).toEqual([]);
});

it('keeps opponent colors out of the first choice', () => {
    expect(getInitialSelectorColor(['blue', 'green'], [], [bot])).toBe('green');
});
