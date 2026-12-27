import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import type { ScoringRule } from '../../../types';
import { recommendationService } from '../../recommendation/RecommendationService';
import type { GameOption } from '../types';
import { useRecommendedGameSetup } from './useRecommendedGameSetup';
import { useStartGamePanelController } from './useStartGamePanelController';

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

function renderPanel(game = board) {
    const onStart = vi.fn();
    return renderHook((options: GameOption[]) => useStartGamePanelController({ options, onStart }), {
        initialProps: [game],
        wrapper: LanguageProvider,
    });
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
    expect(recommendationService.getSuggestedScoringRules).toHaveBeenCalledTimes(3);
    expect(recommendationService.getSuggestedScoringRules).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: other.displayName, locationName: 'Cafe', playerCount: 2,
    }));
    for (const [context] of [...locations.mock.calls, ...counts.mock.calls]) {
        expect(context).not.toHaveProperty('scoringRule');
    }
});

it('predicts the rule once per setup flow and never feeds it back into location or count', async () => {
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockResolvedValue(['COOP', 'LOWEST_WINS']);
    const { result } = renderPanel();
    expect(result.current.scoringRule).toBe('LOWEST_WINS');
    await waitFor(() => expect(result.current).toMatchObject({
        scoringRule: 'COOP', location: 'Cafe', playerCount: 3, isLocationManual: false, isPlayerCountManual: false,
    }));
    expect(rules).toHaveBeenCalledOnce();
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: board.displayName, bggId: board.bggId, locationName: 'Cafe', playerCount: 3,
    }));
    for (const [context] of rules.mock.calls) expect(context).not.toHaveProperty('scoringRule');

    rules.mockClear();
    await act(async () => result.current.handleLocationSelect({ name: 'Park', id: 'loc-id', lastUsed: 0, usageCount: 0 }));
    await act(async () => result.current.setPlayerCount(2));
    expect(rules).toHaveBeenCalledTimes(2);
    const last = rules.mock.calls[rules.mock.calls.length - 1][0];
    expect(last).toMatchObject({ locationName: 'Park', playerCount: 2 });
    await act(async () => result.current.setStartTimeStr('12:30'));
    expect(rules).toHaveBeenCalledTimes(2);
    expect(recommendationService.getSuggestedLocations).toHaveBeenCalledOnce();
    expect(recommendationService.getSuggestedPlayerCounts).toHaveBeenCalledTimes(2);
    expect(result.current.locationId).toBe('loc-id');
    for (const [context] of vi.mocked(recommendationService.getSuggestedPlayerCounts).mock.calls) {
        expect(context).not.toHaveProperty('scoringRule');
    }
});

it('votes only once when the first location renders while the count is still loading', async () => {
    const count = pending<number[]>();
    vi.mocked(recommendationService.getSuggestedPlayerCounts).mockReturnValue(count.promise);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules);
    const { result } = renderPanel();
    await waitFor(() => expect(result.current.location).toBe('Cafe'));
    expect(rules).not.toHaveBeenCalled();
    await act(async () => count.resolve([3]));
    expect(rules).toHaveBeenCalledOnce();
    expect(rules).toHaveBeenCalledWith(expect.objectContaining({ locationName: 'Cafe', playerCount: 3 }));
});

it('uses the clicked game even if the initial panel lookup has not finished', async () => {
    const games = [board, other];
    const initial = pending<string[]>();
    const locations = vi.mocked(recommendationService.getSuggestedLocations)
        .mockReturnValueOnce(initial.promise)
        .mockImplementation(async context => context.gameName === other.displayName ? ['Club'] : ['Cafe']);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules)
        .mockImplementation(async context => context.locationName === 'Club' ? ['COOP_NO_SCORE'] : ['HIGHEST_WINS']);
    const { result } = renderHook(() => useStartGamePanelController({ options: games, onStart: vi.fn() }),
        { wrapper: LanguageProvider });
    expect(locations).toHaveBeenCalledOnce();
    await act(async () => result.current.handleOptionClick(other));
    expect(result.current).toMatchObject({ dockedItem: other, location: 'Club', scoringRule: 'COOP_NO_SCORE' });
    await act(async () => initial.resolve(['Old location']));
    expect(result.current).toMatchObject({ location: 'Club', scoringRule: 'COOP_NO_SCORE' });
    expect(rules).toHaveBeenCalledOnce();
});

it('treats the first tap on the preselected row as a game selection', async () => {
    const locations = vi.mocked(recommendationService.getSuggestedLocations)
        .mockImplementation(async context => context.gameName ? ['Club'] : ['Cafe']);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules)
        .mockImplementation(async context => context.locationName === 'Club' ? ['COOP'] : ['HIGHEST_WINS']);
    const { result } = renderPanel();
    await waitFor(() => expect(result.current.scoringRule).toBe('HIGHEST_WINS'));
    await act(async () => result.current.handleOptionClick(board));
    expect(result.current).toMatchObject({ location: 'Club', scoringRule: 'COOP' });
    expect(locations).toHaveBeenCalledTimes(2);
    expect(rules).toHaveBeenCalledTimes(2);
});

it('restores the prediction when the same game reappears after the list briefly emptied', async () => {
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockResolvedValue(['COOP']);
    const { result, rerender } = renderPanel();
    await waitFor(() => expect(result.current.scoringRule).toBe('COOP'));
    rerender([]);
    await act(async () => rerender([board]));
    expect(result.current.scoringRule).toBe('COOP');
    expect(rules).toHaveBeenCalledTimes(2);
});

it('keeps the newest prediction when returning to a game before its original vote completes', async () => {
    const first = pending<ScoringRule[]>();
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules)
        .mockReturnValueOnce(first.promise).mockResolvedValue(['COOP']);
    const { result, rerender } = renderPanel();
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());
    await act(async () => rerender([other]));
    await act(async () => rerender([board]));
    expect(result.current.scoringRule).toBe('COOP');
    await act(async () => first.resolve(['HIGHEST_WINS']));
    expect(result.current.scoringRule).toBe('COOP');
});

it('locks a manual rule even when the pending vote finishes and resets the lock only on a different game', async () => {
    const slow = pending<ScoringRule[]>();
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockReturnValue(slow.promise);
    const { result, rerender } = renderPanel();
    await waitFor(() => expect(result.current.playerCount).toBe(3));
    expect(rules).toHaveBeenCalled();
    rules.mockClear().mockResolvedValue([]);
    act(() => result.current.setScoringRule('COOP_NO_SCORE'));
    await act(async () => slow.resolve(['HIGHEST_WINS']));
    expect(result.current).toMatchObject({ playerCount: 3, location: 'Cafe', isPlayerCountManual: false, isLocationManual: false });
    expect(recommendationService.getSuggestedLocations).toHaveBeenCalledOnce();
    expect(recommendationService.getSuggestedPlayerCounts).toHaveBeenCalledOnce();
    await act(async () => result.current.setPlayerCount(1));
    await act(async () => result.current.handleLocationChange('Home'));
    rerender([{ ...board }]);
    expect(result.current.scoringRule).toBe('COOP_NO_SCORE');
    expect(rules).not.toHaveBeenCalled();
    rerender([other]);
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());
    expect(result.current.scoringRule).toBe('COOP');
    expect(result.current).toMatchObject({ playerCount: 1, location: 'Home' });
});

it('keeps the rule for the updated count if the first rule request finishes late', async () => {
    const slow = pending<ScoringRule[]>();
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules)
        .mockReturnValueOnce(slow.promise).mockResolvedValue(['COOP']);
    const { result } = renderPanel();
    await waitFor(() => expect(rules).toHaveBeenCalledOnce());
    await act(async () => result.current.setPlayerCount(2));
    expect(rules).toHaveBeenCalledTimes(2);
    expect(result.current.scoringRule).toBe('COOP');
    await act(async () => slow.resolve(['HIGHEST_WINS']));
    expect(result.current.scoringRule).toBe('COOP');
});

it('ignores a late rule after switching boards and falls back when there is no prediction', async () => {
    const slow = pending<ScoringRule[]>();
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockReturnValue(slow.promise);
    const { result, rerender } = renderPanel();
    await waitFor(() => expect(result.current.playerCount).toBe(3));
    rules.mockResolvedValue([]);
    rerender([other]);
    await waitFor(() => expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({ bggId: other.bggId })));
    await act(async () => slow.resolve(['COMPETITIVE_NO_SCORE']));
    expect(result.current.scoringRule).toBe('COOP');
});

it('does not let a previous game finishing its count invalidate the new game rule', async () => {
    const { result, rerender } = renderPanel();
    await waitFor(() => expect(result.current.playerCount).toBe(3));
    const oldCount = pending<number[]>();
    const newRule = pending<ScoringRule[]>();
    vi.mocked(recommendationService.getSuggestedPlayerCounts).mockReturnValueOnce(oldCount.promise);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules).mockReturnValueOnce(newRule.promise);
    act(() => result.current.handleLocationChange('Home'));
    rerender([other]);
    await waitFor(() => expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({ bggId: other.bggId })));
    await act(async () => oldCount.resolve([3]));
    await act(async () => newRule.resolve(['COOP_NO_SCORE']));
    expect(result.current.scoringRule).toBe('COOP_NO_SCORE');
});

it('waits for the existing location and count predictions before voting once on a game switch', async () => {
    const locations = vi.mocked(recommendationService.getSuggestedLocations);
    const counts = vi.mocked(recommendationService.getSuggestedPlayerCounts);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules);
    const { result, rerender } = renderPanel();
    await waitFor(() => expect(result.current.playerCount).toBe(3));

    const nextLocation = pending<string[]>();
    const nextCount = pending<number[]>();
    rules.mockClear().mockResolvedValue(['COOP_NO_SCORE']);
    locations.mockReturnValueOnce(nextLocation.promise);
    counts.mockReturnValueOnce(nextCount.promise);
    rerender([other]);
    expect(counts).toHaveBeenCalledOnce();
    expect(rules).not.toHaveBeenCalled();
    await act(async () => nextLocation.resolve(['Club']));
    expect(counts).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: other.displayName, locationName: 'Club',
    }));
    expect(rules).not.toHaveBeenCalled();
    await act(async () => nextCount.resolve([5]));
    expect(rules).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({ location: 'Club', playerCount: 5, scoringRule: 'COOP_NO_SCORE' });
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({
        gameName: other.displayName, bggId: other.bggId, locationName: 'Club', playerCount: 5,
    }));
});

it('reuses the original field locks and passes the resulting values to the rule vote', async () => {
    const locations = vi.mocked(recommendationService.getSuggestedLocations);
    const counts = vi.mocked(recommendationService.getSuggestedPlayerCounts);
    const rules = vi.mocked(recommendationService.getSuggestedScoringRules);
    const { result } = renderPanel();
    await waitFor(() => expect(result.current.playerCount).toBe(3));

    locations.mockResolvedValueOnce(['Club']);
    await act(async () => result.current.setPlayerCount(2));
    expect(locations.mock.calls[1][0]).not.toHaveProperty('scoringRule');
    expect(rules).toHaveBeenCalledTimes(2);
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({ playerCount: 2, locationName: 'Club' }));
    await act(async () => result.current.handleLocationSelect({ name: 'Home', id: 'id', lastUsed: 0, usageCount: 0 }));
    expect(counts).toHaveBeenCalledOnce();
    expect(locations).toHaveBeenCalledTimes(2);
    expect(rules).toHaveBeenCalledTimes(3);
    expect(result.current).toMatchObject({ playerCount: 2, location: 'Home', locationId: 'id' });
    expect(rules).toHaveBeenLastCalledWith(expect.objectContaining({ playerCount: 2, locationName: 'Home' }));
});

it('releases a manual override between two new games even though both have the same placeholder ID', async () => {
    const first = { ...board, uid: '__CREATE_NEW__', cleanName: undefined, displayName: 'First', bggId: undefined };
    const { result, rerender } = renderPanel(first);
    act(() => result.current.setScoringRule('COOP_NO_SCORE'));
    await act(async () => rerender([{ ...first, displayName: 'Second' }]));
    expect(result.current.scoringRule).toBe('LOWEST_WINS');
});

it('falls back to the current board when a rule lookup fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(recommendationService.getSuggestedScoringRules).mockRejectedValue(new Error('read failed'));
    const { result } = renderPanel(other);
    await waitFor(() => expect(warn).toHaveBeenCalledWith('Scoring rule prediction failed', expect.any(Error)));
    expect(result.current.scoringRule).toBe('COOP');
});
