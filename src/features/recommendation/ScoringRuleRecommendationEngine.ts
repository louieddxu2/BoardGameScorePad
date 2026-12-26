import { SCORING_RULES, type ScoringRule } from '../../types';
import { RelationMapper } from '../../services/relationship/RelationMapper';
import { contextResolver } from './ContextResolver';
import { votingEngine, type Voter } from './VotingEngine';
import { DEFAULT_SCORING_RULE_WEIGHTS, type RecommendationContext, type ScoringRuleRecommendationWeights } from './types';

/** Live suggestions and pre-training evaluation must rank the same five rules, including ties. */
export function rankScoringRules(voters: Voter[], weights: ScoringRuleRecommendationWeights): ScoringRule[] {
    const limit = RelationMapper.getVotingLimit('gameModes');
    const scores = votingEngine.calculateScores(voters, weights, 'gameModes', [], limit);
    return SCORING_RULES
        .filter(rule => (scores.get(rule) ?? 0) > 0)
        .sort((a, b) => scores.get(b)! - scores.get(a)!)
        .slice(0, limit);
}

export class ScoringRuleRecommendationEngine {
    public async generateSuggestions(
        context: RecommendationContext,
        weights = DEFAULT_SCORING_RULE_WEIGHTS,
    ): Promise<ScoringRule[]> {
        return rankScoringRules(await contextResolver.resolveScoringRuleContext(context), weights);
    }
}

export const scoringRuleRecommendationEngine = new ScoringRuleRecommendationEngine();
