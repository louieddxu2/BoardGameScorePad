import { db } from '../../db';
import { SCORING_RULES, type ScoringRule } from '../../types';
import { RelationMapper } from '../../services/relationship/RelationMapper';
import { contextResolver } from './ContextResolver';
import { votingEngine } from './VotingEngine';
import { DEFAULT_SCORING_RULE_WEIGHTS, type RecommendationContext } from './types';

export class ScoringRuleRecommendationEngine {
    public async generateSuggestions(
        context: RecommendationContext,
        weights = DEFAULT_SCORING_RULE_WEIGHTS,
    ): Promise<ScoringRule[]> {
        const voters = await contextResolver.resolveScoringRuleContext(context);
        if (context.knownPlayerIds?.length) {
            const playerVoters = await contextResolver.resolvePlayerVoters(context.knownPlayerIds);
            voters.push(...playerVoters);
        }
        const modeIds = new Set(await db.savedGameModes.toCollection().primaryKeys());
        const limit = RelationMapper.getVotingLimit('gameModes', modeIds.size);
        const scores = votingEngine.calculateScores(voters, weights, 'gameModes', [], limit);
        // Like locations, only resolve votes for entries present in the current model.
        return Array.from(scores.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([id]) => id)
            .filter((id): id is ScoringRule => modeIds.has(id) && SCORING_RULES.some(rule => rule === id))
            .slice(0, limit);
    }
}

export const scoringRuleRecommendationEngine = new ScoringRuleRecommendationEngine();
