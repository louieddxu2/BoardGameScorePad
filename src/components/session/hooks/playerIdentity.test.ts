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
  it('restores a linked player after renaming the opponent and saving the game', () => {
    const original = player({ isIdentityManuallySet: true });
    const bot = { ...original, ...toggleVirtualIdentity(original, original.name, 'Player 1', 1), name: 'Automa' };
    expect(bot).toMatchObject({ isVirtual: true, linkedPlayerId: undefined });
    const resumed: Player = JSON.parse(JSON.stringify(bot));
    expect(toggleVirtualIdentity(resumed, 'Automa', 'Player 1', 1)).toEqual({
      name: original.name, linkedPlayerId: 'saved-a', isVirtual: false, isIdentityManuallySet: true, humanIdentity: undefined,
    });
  });

  it('uses the localized seat name for an opponent without an earlier identity', () => {
    const bot = player({ isVirtual: true, name: '🤖 1', linkedPlayerId: undefined });
    expect(toggleVirtualIdentity(bot, bot.name, 'Player 2', 1)).toMatchObject({ name: 'Player 2', isIdentityManuallySet: false });
  });

  it('preserves a newly typed name without restoring the old link', () => {
    const bot = toggleVirtualIdentity(player(), 'Bob', 'Player 1', 1);
    expect(bot.humanIdentity).toEqual({ name: 'Bob', linkedPlayerId: undefined, isIdentityManuallySet: true });
  });
});
