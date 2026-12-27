import { db } from '../../db';
import { SCORING_RULES, type ScoringRule } from '../../types';
import { RelationMapper } from '../../services/relationship/RelationMapper';
import { contextResolver } from './ContextResolver';
import { votingEngine, type Voter } from './VotingEngine';
import { DEFAULT_SCORING_RULE_WEIGHTS, type RecommendationContext, type ScoringRuleRecommendationWeights } from './types';

/** Setup and history evaluation keep the same vote order on ties. */
export function rankScoringRules(
    voters: Voter[],
    weights: ScoringRuleRecommendationWeights,
    modeIds?: ReadonlySet<string>,
): ScoringRule[] {
    const limit = RelationMapper.getVotingLimit('gameModes', modeIds?.size);
    const scores = votingEngine.calculateScores(voters, weights, 'gameModes', [], limit);
    return Array.from(scores.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => id)
        .filter((id): id is ScoringRule => (!modeIds || modeIds.has(id)) && SCORING_RULES.some(rule => rule === id))
        .slice(0, limit);
}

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
        const keys = await db.savedGameModes.toCollection().primaryKeys();
        const modeIds = new Set(keys.filter((id): id is string => typeof id === 'string'));
        return rankScoringRules(voters, weights, modeIds);
    }
}

export const scoringRuleRecommendationEngine = new ScoringRuleRecommendationEngine();
