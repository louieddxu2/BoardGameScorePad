import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../../db';
import { SCORING_RULES, type SavedListItem, type ScoringRule } from '../../types';
import { getTimeSlot } from '../../utils/playContext';
import { toHumanCount } from '../../utils/playerSeats';
import { recommendationService } from './RecommendationService';
import { votingEngine } from './VotingEngine';
import { DEFAULT_SCORING_RULE_WEIGHTS } from './types';
import { SCORING_RULE_WEIGHTS_ID, weightAdjustmentEngine } from './WeightAdjustmentEngine';

function voter(id: string, rule: string): SavedListItem {
    return {
        id, name: id, lastUsed: 100, usageCount: 1,
        meta: { relations: { gameModes: [{ id: rule, count: 1 }] } },
    };
}

beforeEach(async () => {
    await db.open();
    await db.savedGameModes.bulkPut(SCORING_RULES.map(id => ({ id, name: id, lastUsed: 0, usageCount: 0 })));
});
afterEach(async () => {
    vi.restoreAllMocks();
    await db.delete();
});

it.each([
    ['COOP', 'HIGHEST_WINS'],
    ['HIGHEST_WINS', 'COOP'],
])('keeps the voting order for tied scores of %s and %s', async (first, second) => {
    await db.savedGames.put(voter('game', first));
    await db.savedLocations.put(voter('Club', second));
    expect(await recommendationService.getSuggestedScoringRules({ gameName: 'game', locationName: 'Club' }))
        .toEqual([first, second]);
});

it('uses the stored rule weights and includes only the players known at setup', async () => {
    await db.savedGames.put({ ...voter('game', 'COOP'), bggId: '1' });
    await db.savedPlayers.put(voter('p', 'HIGHEST_WINS'));
    await db.savedLocations.put(voter('Home', 'LOWEST_WINS'));
    await weightAdjustmentEngine.saveWeights(SCORING_RULE_WEIGHTS_ID, {
        ...DEFAULT_SCORING_RULE_WEIGHTS, game: 2, location: 3, relatedPlayer: 4,
    });
    const context = { gameName: 'Alias', bggId: '1', locationName: 'Home' };
    expect(await recommendationService.getSuggestedScoringRules(context)).toEqual(['LOWEST_WINS', 'COOP']);
    expect(await recommendationService.getSuggestedScoringRules({ ...context, knownPlayerIds: ['p'] }))
        .toEqual(['HIGHEST_WINS', 'LOWEST_WINS']);
});

it('keeps valid short-term votes and ignores references to missing rules', async () => {
    await db.savedCurrentSession.put(voter('current_session', 'HIGHEST_WINS'));
    expect(await recommendationService.getSuggestedScoringRules({})).toEqual(['HIGHEST_WINS']);
    await db.savedGameModes.delete('HIGHEST_WINS');
    expect(await recommendationService.getSuggestedScoringRules({})).toEqual([]);
});

it('resolves all rule voters while excluding the target rule from its own prediction', async () => {
    const timestamp = 60000;
    await db.savedGames.put(voter('game', 'COOP'));
    await db.savedPlayers.put(voter('p', 'COOP'));
    await db.savedLocations.put(voter('Home', 'COOP'));
    await db.savedGameModes.put(voter('COOP', 'COOP'));
    await db.savedPlayerCounts.put(voter('count_2', 'COOP'));
    await db.savedTimeSlots.put(voter(getTimeSlot(timestamp).id, 'COOP'));
    await db.savedWeekdays.put(voter('weekday_' + new Date(timestamp).getDay(), 'COOP'));
    await db.savedCurrentSession.put(voter('current_session', 'COOP'));
    await db.savedGameLifecycleContexts.bulkPut([
        voter('game_play_stage:second', 'COOP'), voter('game_recency:within_1_day', 'COOP'),
    ]);
    const vote = vi.spyOn(votingEngine, 'calculateScores');
    await recommendationService.getSuggestedScoringRules({
        gameName: 'game', locationName: 'Home', playerCount: toHumanCount(2),
        knownPlayerIds: ['p', 'p'], timestamp, scoringRule: 'COOP',
    });
    const [voters] = vote.mock.calls[0];
    expect(voters.map(v => v.factor).sort()).toEqual(Object.keys(DEFAULT_SCORING_RULE_WEIGHTS).sort());
});

it.each<ScoringRule>(['COOP', 'COOP_NO_SCORE', 'COMPETITIVE_NO_SCORE', 'LOWEST_WINS', 'HIGHEST_WINS'])(
    'supports %s and never returns unrecognized relation IDs', async rule => {
        await db.savedGames.put(voter('game', rule));
        await db.savedLocations.put(voter('Club', 'invalid'));
        await db.savedGameModes.put(voter('invalid', 'invalid'));
        await db.savedGameModes.put(voter('COOP', 'HIGHEST_WINS'));
        const suggested = await recommendationService.getSuggestedScoringRules({
            gameName: 'game', locationName: 'Club', scoringRule: 'COOP',
        });
        expect(suggested).toEqual([rule]);
    }
);
