import { describe, expect, it, vi } from 'vitest';
import { GameSession } from '../../types';
import { routeMultiplayerSessionUpdate } from './multiplayerSessionUpdateRouter';

const session = (): GameSession => ({ id: 's1', templateId: 't1', name: 'Test', startTime: 1, status: 'active', players: [
  { id: 'p1', name: 'P1', color: '#fff', scores: {}, totalScore: 0 },
  { id: 'p2', name: 'P2', color: '#000', scores: {}, totalScore: 0 },
] });

describe('multiplayer session update router', () => {
  it('routes participant score changes as compact patches for claimed players only', async () => {
    const previous = session();
    const next = { ...previous, players: previous.players.map((player) => player.id === 'p1' ? { ...player, scores: { points: { parts: [7] } }, totalScore: 7 } : player) };
    const queueScoreValuePatch = vi.fn(async () => undefined);
    await routeMultiplayerSessionUpdate({ previous, next, claimedPlayerIds: ['p1'], runtime: { role: 'player', controller: { isActive: () => true, queueScoreValuePatch, queueTotalAdjustment: vi.fn() } } as any });
    expect(queueScoreValuePatch).toHaveBeenCalledWith(expect.objectContaining({ targetPlayerId: 'p1', colId: 'points', scoreValue: { parts: [7] } }));
  });

  it('does not admit later cell or total edits after leaving during an earlier write', async () => {
    const previous = session();
    const next = { ...previous, players: [{ ...previous.players[0],
      scores: { first: { parts: [1] }, second: { parts: [2] } }, bonusScore: 3,
    }] };
    let active = true;
    const queueScoreValuePatch = vi.fn(async () => { active = false; });
    const queueTotalAdjustment = vi.fn();
    await routeMultiplayerSessionUpdate({ previous, next, claimedPlayerIds: ['p1'], runtime: {
      role: 'player', controller: { isActive: () => active, queueScoreValuePatch, queueTotalAdjustment },
    } as any });
    expect(queueScoreValuePatch).toHaveBeenCalledTimes(1);
    expect(queueTotalAdjustment).not.toHaveBeenCalled();
  });

  it('lets the host publish a complete authoritative session update', async () => {
    const previous = session(); const next = { ...previous, name: 'Changed' };
    const applyLocalSession = vi.fn(async () => ({ session: next }));
    await expect(routeMultiplayerSessionUpdate({ previous, next, runtime: { role: 'host', controller: { applyLocalSession } } as any })).resolves.toEqual(next);
    expect(applyLocalSession).toHaveBeenCalledWith(next, previous);
  });

  it('sends the new total when scores and total adjustment arrive together', async () => {
    const player = { id: 'p1', name: 'P1', scores: {}, totalScore: 10, bonusScore: 0 };
    const previous = { players: [player] } as unknown as GameSession;
    const next = { players: [{ ...player, scores: { first: { parts: [20] } }, totalScore: 24, bonusScore: 4 }] } as unknown as GameSession;
    const calls: unknown[] = [];
    await routeMultiplayerSessionUpdate({ previous, next, claimedPlayerIds: ['p1'], runtime: { role: 'player', controller: {
      isActive: () => true,
      queueScoreValuePatch: vi.fn(async patch => { calls.push(patch.colId); }),
      queueTotalAdjustment: vi.fn(async patch => { calls.push(patch.targetTotal); }),
    } } as any });
    expect(calls).toEqual(['first', 24]);
  });
});
