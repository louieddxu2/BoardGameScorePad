import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScoringRule } from '../../../types';
import { recommendationService } from '../../recommendation/RecommendationService';
import type { GameOption } from '../types';
import { useRecommendedGameSetup } from './useRecommendedGameSetup';

const board: GameOption = {
    uid: 'alpha', displayName: 'Alpha (English)', cleanName: 'Alpha', bggId: '123',
    lastUsed: 0, usageCount: 0, isPinned: false, defaultPlayerCount: 4,
    defaultScoringRule: 'LOWEST_WINS', _searchTokens: [],
};
const other: GameOption = {
    ...board, uid: 'beta', displayName: 'Beta (English)', cleanName: 'Beta', bggId: '456', defaultScoringRule: 'COOP',
};

function pending<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(complete => { resolve = complete; });
    return { promise, resolve };
}

beforeEach(() => {
    vi.spyOn(recommendationService, 'getSuggestedLocations').mockResolvedValue(['Cafe']);
    vi.spyOn(recommendationService, 'getSuggestedPlayerCounts').mockResolvedValue([3]);
    vi.spyOn(recommendationService, 'getSuggestedScoringRules').mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); });

it('preserves the original location and count inputs on initial selection, a count edit and a game switch', async () => {
    const locations = vi.mocked(recommendationService.getSuggestedLocations);
    const counts = vi.mocked(recommendationService.getSuggestedPlayerCounts);
    const { result, rerender } = renderHook(useRecommendedGameSetup, { initialProps: board });
    await waitFor(() => expect(result.current.playerCount).toBe(3));
    expect(locations).toHaveBeenCalledWith(expect.objectContaining({
        gameName: undefined, bggId: undefined, playerCount: undefined,
    }));
    expect(counts).toHaveBeenCalledWith(expect.objectContaining({
        gameName: board.displayName, bggId: board.bggId, locationName: 'Cafe',
    }));
    await act(async () => result.current.setPlayerCount(2));
    expect(locations).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: board.displayName, bggId: board.bggId, playerCount: 2,
    }));
    await act(async () => rerender(other));
    expect(locations).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: other.displayName, bggId: other.bggId, playerCount: undefined,
    }));
    expect(counts).toHaveBeenCalledOnce();
    expect(result.current.playerCount).toBe(2);
});

it('uses the first board default immediately and votes once with the settled location and count', async () => {
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockResolvedValue(['COOP', 'LOWEST_WINS']);
    const { result } = renderHook(() => useRecommendedGameSetup(board));
    expect(result.current.scoringRule).toBe('LOWEST_WINS');
    await waitFor(() => expect(result.current.scoringRule).toBe('COOP'));
    expect(rules).toHaveBeenCalledTimes(1);
    expect(rules).toHaveBeenCalledWith(expect.objectContaining({
        gameName: board.displayName, bggId: board.bggId, locationName: 'Cafe', playerCount: 3,
    }));
    expect(rules.mock.calls[0][0]).not.toHaveProperty('scoringRule');

    await act(async () => result.current.setLocation('Park', 'loc-id'));
    await act(async () => result.current.setPlayerCount(2));
    expect(rules).toHaveBeenCalledTimes(3);
    const last = rules.mock.calls[rules.mock.calls.length - 1][0];
    expect(last).toMatchObject({ locationName: 'Park', playerCount: 2 });
    await act(async () => result.current.setStartTimeStr('12:30'));
    expect(rules).toHaveBeenCalledTimes(3);
    expect(recommendationService.getSuggestedLocations).toHaveBeenCalledOnce();
    expect(recommendationService.getSuggestedPlayerCounts).toHaveBeenCalledTimes(2);
    expect(result.current.locationId).toBe('loc-id');
});

it('locks a manual rule even when the pending vote finishes and resets the lock only on a different game', async () => {
    const slow = pending<ScoringRule[]>();
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderHook(useRecommendedGameSetup, { initialProps: board });
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());
    act(() => result.current.setScoringRule('COOP_NO_SCORE'));
    await act(async () => slow.resolve(['HIGHEST_WINS']));
    await act(async () => result.current.setPlayerCount(1));
    await act(async () => result.current.setLocation('Home'));
    rerender({ ...board });
    expect(result.current.scoringRule).toBe('COOP_NO_SCORE');
    expect(rules).toHaveBeenCalledOnce();
    rerender(other);
    await waitFor(() => expect(rules).toHaveBeenCalledTimes(2));
    expect(result.current.scoringRule).toBe('COOP');
    expect(result.current).toMatchObject({ playerCount: 1, location: 'Home' });
});

it('ignores a late rule after switching boards and falls back when there is no prediction', async () => {
    const slow = pending<ScoringRule[]>();
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockReturnValueOnce(slow.promise);
    const { result, rerender } = renderHook(useRecommendedGameSetup, { initialProps: board });
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());
    rerender(other);
    await waitFor(() => expect(rules).toHaveBeenCalledTimes(2));
    await act(async () => slow.resolve(['COMPETITIVE_NO_SCORE']));
    expect(result.current.scoringRule).toBe('COOP');
});

it('passes the new location to the count prediction before requesting a rule on a game switch', async () => {
    const locations = vi.mocked(recommendationService.getSuggestedLocations);
    const counts = vi.mocked(recommendationService.getSuggestedPlayerCounts);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules);
    const { result, rerender } = renderHook(useRecommendedGameSetup, { initialProps: board });
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());

    const nextLocation = pending<string[]>();
    const nextCount = pending<number[]>();
    locations.mockReturnValueOnce(nextLocation.promise);
    counts.mockReturnValueOnce(nextCount.promise);
    rerender(other);
    expect(counts).toHaveBeenCalledOnce();
    expect(rules).toHaveBeenCalledOnce();
    await act(async () => nextLocation.resolve(['Club']));
    expect(counts).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: other.displayName, locationName: 'Club',
    }));
    expect(rules).toHaveBeenCalledOnce();
    await act(async () => nextCount.resolve([5]));
    expect(result.current).toMatchObject({ location: 'Club', playerCount: 5 });
    expect(rules).toHaveBeenCalledTimes(2);
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: other.displayName, bggId: other.bggId, locationName: 'Club', playerCount: 5,
    }));
});

it('reuses the original field locks and passes the resulting values to the rule vote', async () => {
    const locations = vi.mocked(recommendationService.getSuggestedLocations);
    const counts = vi.mocked(recommendationService.getSuggestedPlayerCounts);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules);
    const { result } = renderHook(() => useRecommendedGameSetup(board));
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());

    locations.mockResolvedValueOnce(['Club']);
    await act(async () => result.current.setPlayerCount(2));
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({ playerCount: 2, locationName: 'Club' }));
    await act(async () => result.current.setLocation('Home', 'id'));
    expect(counts).toHaveBeenCalledOnce();
    expect(locations).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ playerCount: 2, location: 'Home', locationId: 'id' });
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({ playerCount: 2, locationName: 'Home' }));
});

it('releases a manual override between two new games even though both have the same placeholder ID', async () => {
    const first = { ...board, uid: '__CREATE_NEW__', cleanName: undefined, displayName: 'First', bggId: undefined };
    const { result, rerender } = renderHook(useRecommendedGameSetup, { initialProps: first });
    act(() => result.current.setScoringRule('COOP_NO_SCORE'));
    await act(async () => rerender({ ...first, displayName: 'Second' }));
    expect(result.current.scoringRule).toBe('LOWEST_WINS');
});

it('falls back to the current board when a rule lookup fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(recommendationService.getSuggestedScoringRules).mockRejectedValueOnce(new Error('read failed'));
    const { result } = renderHook(() => useRecommendedGameSetup(other));
    await waitFor(() => expect(warn).toHaveBeenCalledWith('Scoring rule prediction failed', expect.any(Error)));
    expect(result.current.scoringRule).toBe('COOP');
});
