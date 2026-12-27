import { useCallback, useState } from 'react';
import { SCORING_RULES, type ScoringRule } from '../../../types';
import { toHumanCount } from '../../../utils/playerSeats';
import { recommendationService } from '../../recommendation/RecommendationService';

interface RuleSetup {
    gameKey?: string;
    gameName?: string;
    bggId?: string;
    defaultScoringRule?: string;
}

/** Each entry point supplies the location and count from its own setup flow. */
export function useRecommendedScoringRule({ gameKey, gameName, bggId, defaultScoringRule }: RuleSetup) {
    const fallback = SCORING_RULES.find(rule => rule === defaultScoringRule) ?? 'HIGHEST_WINS';
    const [choice, setChoice] = useState({ gameKey, rule: fallback, manual: false });
    if (choice.gameKey !== gameKey) setChoice({ gameKey, rule: fallback, manual: false });

    const recommendScoringRule = useCallback(async (playerCount: number, locationName?: string) => {
        if (!gameKey || choice.manual) return;
        try {
            const [rule] = await recommendationService.getSuggestedScoringRules({
                gameName, bggId, locationName,
                playerCount: toHumanCount(playerCount), timestamp: Date.now(),
            });
            if (rule) {
                setChoice(current => current.gameKey === gameKey && !current.manual
                    ? { gameKey, rule, manual: false }
                    : current);
            }
        } catch (error) {
            console.warn('Scoring rule prediction failed', error);
        }
    }, [gameKey, gameName, bggId, choice.manual]);

    return {
        scoringRule: choice.rule,
        setScoringRule: (rule: ScoringRule) => setChoice({ gameKey, rule, manual: true }),
        recommendScoringRule,
    };
}
