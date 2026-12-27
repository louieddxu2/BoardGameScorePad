import { useCallback, useRef, useState } from 'react';
import { SCORING_RULES, type ScoringRule } from '../../../types';
import { toHumanCount } from '../../../utils/playerSeats';
import { recommendationService } from '../../recommendation/RecommendationService';

interface RuleSetup {
    gameKey?: string;
    savedGameId?: string;
    gameName?: string;
    bggId?: string;
    defaultScoringRule?: string;
}

/** Each entry point supplies the location and count from its own setup flow. */
export function useRecommendedScoringRule({ gameKey, savedGameId, gameName, bggId, defaultScoringRule }: RuleSetup) {
    const fallback = SCORING_RULES.find(rule => rule === defaultScoringRule) ?? 'HIGHEST_WINS';
    const [choice, setChoice] = useState({ gameKey, rule: fallback, manual: false });
    if (choice.gameKey !== gameKey) setChoice({ gameKey, rule: fallback, manual: false });

    // Keep request order even when the user switches away and back to the same game.
    const latest = useRef(0);
    const recommendScoringRule = useCallback(async (playerCount: number, locationName?: string) => {
        if (!gameKey || choice.manual) return;
        const request = ++latest.current;
        try {
            const [rule] = await recommendationService.getSuggestedScoringRules({
                savedGameId, gameName, bggId, locationName,
                playerCount: toHumanCount(playerCount), timestamp: Date.now(),
            });
            if (request !== latest.current) return;
            setChoice(current => current.gameKey === gameKey && !current.manual
                ? { gameKey, rule: rule ?? fallback, manual: false }
                : current);
        } catch (error) {
            console.warn('Scoring rule prediction failed', error);
        }
    }, [gameKey, savedGameId, gameName, bggId, fallback, choice.manual]);

    return {
        scoringRule: choice.rule,
        setScoringRule: (rule: ScoringRule) => setChoice({ gameKey, rule, manual: true }),
        recommendScoringRule,
    };
}
