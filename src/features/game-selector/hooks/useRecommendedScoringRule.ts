import { useEffect, useState } from 'react';
import { parseStartTime } from '../../../hooks/sessionRecords';
import { SCORING_RULES, type ScoringRule } from '../../../types';
import { toHumanCount } from '../../../utils/playerSeats';
import { recommendationService } from '../../recommendation/RecommendationService';

interface RuleSetup {
    gameKey?: string;
    gameName?: string;
    bggId?: string;
    defaultScoringRule?: string;
    playerCount: number;
    location?: string;
    startTimeStr: string;
    ready?: boolean;
}

/** Shared by both new-game entry points. A manual choice belongs to this game alone. */
export function useRecommendedScoringRule({
    gameKey, gameName, bggId, defaultScoringRule, playerCount, location, startTimeStr, ready = true,
}: RuleSetup) {
    const [choice, setChoice] = useState<{ gameKey?: string; rule: ScoringRule; manual: boolean }>();
    if (choice && choice.gameKey !== gameKey) setChoice(undefined);
    const manual = choice?.manual === true;

    useEffect(() => {
        if (!gameKey || !ready || !startTimeStr || manual) return;
        let cancelled = false;
        const predict = async () => {
            let rule: ScoringRule | undefined;
            try {
                [rule] = await recommendationService.getSuggestedScoringRules({
                    gameName, bggId, locationName: location?.trim() || undefined,
                    playerCount: toHumanCount(playerCount), timestamp: parseStartTime(startTimeStr),
                });
            } catch (error) {
                if (!cancelled) console.warn('Scoring rule prediction failed', error);
            }
            if (cancelled) return;
            setChoice(previous => {
                if (previous?.manual) return previous;
                return rule ? { gameKey, rule, manual: false } : undefined;
            });
        };
        void predict();
        return () => { cancelled = true; };
    }, [gameKey, gameName, bggId, playerCount, location, startTimeStr, ready, manual]);

    const fallback = SCORING_RULES.find(rule => rule === defaultScoringRule) ?? 'HIGHEST_WINS';
    return {
        scoringRule: choice?.rule ?? fallback,
        setScoringRule: (rule: ScoringRule) => setChoice({ gameKey, rule, manual: true }),
    };
}
