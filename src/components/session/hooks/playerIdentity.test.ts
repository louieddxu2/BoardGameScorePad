import { describe, expect, it } from 'vitest';
import { Player } from '../../../types';
import { resolveManualIdentityFlag, toggleVirtualIdentity } from './playerIdentity';

const player = (overrides: Partial<Player> = {}): Player => ({
  id: 'player_1',
  name: 'Predicted Alice',
  linkedPlayerId: 'saved-a',
  color: '#fff',
  scores: {},
  totalScore: 0,
  ...overrides
});

describe('resolveManualIdentityFlag', () => {
  it('marks changed or explicitly selected identities as manual', () => {
    expect(resolveManualIdentityFlag(player(), 'Alice', 'saved-a', false)).toBe(true);
    expect(resolveManualIdentityFlag(player(), 'Predicted Alice', 'saved-a', true)).toBe(true);
  });

  it('does not mark an untouched prediction and clears the flag for an empty slot', () => {
    expect(resolveManualIdentityFlag(player(), 'Predicted Alice', 'saved-a', false)).toBe(false);
    expect(resolveManualIdentityFlag(player({ isIdentityManuallySet: true }), '', undefined, false)).toBe(false);
  });
});

describe('toggleVirtualIdentity', () => {
  it('restores a linked player even after renaming the opponent', () => {
    const original = player({ isIdentityManuallySet: true });
    const bot = toggleVirtualIdentity(original, original.name, undefined, 'Player 1', 1);
    expect(bot.updates.linkedPlayerId).toBeUndefined();
    const human = toggleVirtualIdentity({ ...original, ...bot.updates }, 'Automa', bot.previous, 'Player 1', 1);
    expect(human.updates).toEqual({ name: original.name, linkedPlayerId: 'saved-a', isVirtual: false, isIdentityManuallySet: true });
  });

  it('uses the localized seat name for an opponent without an earlier identity', () => {
    const bot = player({ isVirtual: true, name: '🤖 1', linkedPlayerId: undefined });
    const human = toggleVirtualIdentity(bot, bot.name, undefined, 'Player 2', 1);
    expect(human.updates.name).toBe('Player 2');
    expect(human.updates.isIdentityManuallySet).toBe(false);
  });

  it('preserves a newly typed name without restoring the old link', () => {
    const bot = toggleVirtualIdentity(player(), 'Bob', undefined, 'Player 1', 1);
    expect(bot.previous).toEqual({ name: 'Bob', linkedPlayerId: undefined, isIdentityManuallySet: true });
  });
});
