import { useEffect, useState } from 'react';
import { SCORING_RULES, type ScoringRule } from '../../../types';
import { toHumanCount } from '../../../utils/playerSeats';
import { recommendationService } from '../../recommendation/RecommendationService';

interface RuleSetup {
    gameKey?: string;
    gameName?: string;
    bggId?: string;
    defaultScoringRule?: string;
    playerCount: number;
    locationName?: string;
}

/** Both entry points supply their existing field values. Only the scoring rule is updated here. */
export function useRecommendedScoringRule({
    gameKey, gameName, bggId, defaultScoringRule, playerCount, locationName,
}: RuleSetup) {
    const [choice, setChoice] = useState<{ gameKey?: string; rule: ScoringRule; manual: boolean }>();
    if (choice && choice.gameKey !== gameKey) setChoice(undefined);
    const manual = choice?.manual === true;

    useEffect(() => {
        if (!gameKey || manual) return;
        let cancelled = false;
        const predict = async () => {
            try {
                const [rule] = await recommendationService.getSuggestedScoringRules({
                    gameName, bggId, locationName,
                    playerCount: toHumanCount(playerCount), timestamp: Date.now(),
                });
                if (cancelled) return;
                setChoice(current => {
                    if (current?.manual) return current;
                    return rule ? { gameKey, rule, manual: false } : undefined;
                });
            } catch (error) {
                if (!cancelled) console.warn('Scoring rule prediction failed', error);
            }
        };
        void predict();
        return () => { cancelled = true; };
    }, [gameKey, gameName, bggId, locationName, playerCount, manual]);

    const fallback = SCORING_RULES.find(rule => rule === defaultScoringRule) ?? 'HIGHEST_WINS';
    return {
        scoringRule: choice?.rule ?? fallback,
        setScoringRule: (rule: ScoringRule) => setChoice({ gameKey, rule, manual: true }),
    };
}
