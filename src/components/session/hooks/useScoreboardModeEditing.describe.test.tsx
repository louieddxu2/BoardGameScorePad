import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import type { GameTemplate } from '../../../types';
import { useScoreboardModeEditing } from './useScoreboardModeEditing';

beforeEach(() => localStorage.setItem('app_language', 'en'));

const coins = { id: 'coins', name: 'Coins', formula: 'a1', inputType: 'keypad' as const, isScoring: true };
const options = [{ id: 'a', name: 'Harbor' }, { id: 'b', name: 'Dragon' }];
const board: GameTemplate = {
    id: 'board', name: 'Board', createdAt: 1, columns: [coins],
    scoreboardModes: { options, columns: [{ requiredModeIds: ['a'], column: { ...coins, id: 'coins-a' } }] },
};
const wrapper = ({ children }: { children: ReactNode }) => <LanguageProvider>{children}</LanguageProvider>;

it('explains in one sentence where the item shows with the chosen expansions', () => {
    const { result } = renderHook(() => useScoreboardModeEditing(board), { wrapper });
    const describe = result.current.describe;
    expect(describe('Gems', { options, requiredModeIds: [] }, 'gems')).toEqual({ message: 'Base game item, shown in every game.', base: true });
    expect(describe('Coins', { options, requiredModeIds: [] }, 'coins').message).toBe('Base game item; an expansion that replaces it uses its own version when on.');
    expect(describe('Gems', { options, requiredModeIds: ['a'] }).message).toBe('Adds this item when “Harbor” is on.');
    expect(describe('Gems', { options, requiredModeIds: ['a', 'b'] }).message).toBe('Adds this item only when “Harbor” and “Dragon” are on.');
    expect(describe('Coins', { options, requiredModeIds: ['b'] }).message).toBe('Replaces the base “Coins” when “Dragon” is on.');
});
