import { useEffect, useMemo, useRef, useState } from 'react';
import { toHumanCount } from '../../../utils/playerSeats';
import { recommendationService } from '../../recommendation/RecommendationService';
import type { GameOption } from '../types';
import { useRecommendedScoringRule } from './useRecommendedScoringRule';

async function recommendLocation(gameName?: string, bggId?: string, count?: number) {
    try {
        const suggestions = await recommendationService.getSuggestedLocations({
            gameName, bggId,
            playerCount: count === undefined ? undefined : toHumanCount(count),
            timestamp: Date.now(),
        });
        return suggestions[0];
    } catch (error) {
        console.warn('Location prediction failed', error);
    }
}

async function recommendCount(gameName: string, bggId: string | undefined, locationName: string) {
    try {
        const suggestions = await recommendationService.getSuggestedPlayerCounts({
            gameName, bggId, locationName, timestamp: Date.now(),
        });
        return suggestions[0];
    } catch (error) {
        console.warn('Player count prediction failed', error);
    }
}

export const useRecommendedGameSetup = (activeGame: GameOption | null) => {
    const [suggestedCount, setSuggestedCount] = useState(4);
    const [suggestedLocation, setSuggestedLocation] = useState('');
    const [locationId, setLocationId] = useState<string>();
    const [startTimeStr, setStartTimeStr] = useState(() => {
        const now = new Date();
        return [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');
    });
    // Only explicit edits drive another prediction. Automatic values never feed back into this request.
    const [manualCount, setManualCount] = useState<number>();
    const [manualLocation, setManualLocation] = useState<string>();
    const playerCount = manualCount ?? suggestedCount;
    const location = manualLocation ?? suggestedLocation;
    const coldStart = useRef(true);
    const gameKey = activeGame?.uid === '__CREATE_NEW__'
        ? 'new:' + activeGame.displayName
        : activeGame?.templateId ?? activeGame?.uid;
    const gameName = activeGame?.cleanName || activeGame?.displayName;
    const bggId = activeGame?.bggId;
    const request = useMemo(() => ({ gameKey, gameName, bggId, manualCount, manualLocation }),
        [gameKey, gameName, bggId, manualCount, manualLocation]);
    const [resolved, setResolved] = useState<typeof request>();

    useEffect(() => {
        const { gameKey, gameName, bggId, manualCount, manualLocation } = request;
        if (!gameKey || !gameName) return;
        let cancelled = false;
        // The initial location uses the time alone. Switching games uses the chosen game.
        const startWithTime = coldStart.current && manualCount === undefined;
        coldStart.current = false;
        const resolveSetup = async () => {
            let nextLocation = manualLocation ?? location;
            if (manualLocation === undefined) {
                const suggested = startWithTime
                    ? await recommendLocation()
                    : await recommendLocation(gameName, bggId, manualCount);
                if (cancelled) return;
                if (suggested) {
                    nextLocation = suggested;
                    setSuggestedLocation(suggested);
                    setLocationId(undefined);
                }
            }

            if (manualCount === undefined) {
                const suggested = await recommendCount(gameName, bggId, nextLocation);
                if (cancelled) return;
                if (suggested) setSuggestedCount(suggested);
            }
            setResolved(request);
        };
        void resolveSetup();
        return () => { cancelled = true; };
    }, [request]);

    // Vote once with the settled location and count, including on the first selected game.
    const rule = useRecommendedScoringRule({
        gameKey, gameName, bggId, defaultScoringRule: activeGame?.defaultScoringRule,
        playerCount, location, startTimeStr, ready: resolved === request,
    });

    return {
        playerCount,
        setPlayerCount: (value: number | ((previous: number) => number)) =>
            setManualCount(previous => typeof value === 'function' ? value(previous ?? suggestedCount) : value),
        isPlayerCountManual: manualCount !== undefined,
        location,
        setLocation: (value: string, id?: string) => {
            setManualLocation(value);
            setLocationId(id);
        },
        isLocationManual: manualLocation !== undefined,
        locationId, setLocationId,
        ...rule,
        startTimeStr, setStartTimeStr,
    };
};
