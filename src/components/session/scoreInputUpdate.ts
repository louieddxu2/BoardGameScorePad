import type { GameSession, ScoreColumn, ScoreValue } from '../../types';
import { syncPartsFromIds } from '../../utils/scoring';
import { isSumPartsFormula } from '../../utils/scoreColumnFormula';

type ScoreInputValue = number | string | {
    value?: number | string;
    history?: string[];
    factors?: Array<number | string>;
    optionId?: string;
    multiOptionIds?: string[];
};

const toScoreValue = (column: ScoreColumn, value: ScoreInputValue): ScoreValue => {
    const input = typeof value === 'object' ? value : undefined;
    let parts: number[] = [];
    let optionId: string | undefined;
    let multiOptionIds: string[] | undefined;

    if (isSumPartsFormula(column.formula)) {
        parts = (input?.history || []).map(part => parseFloat(part)).filter(n => !isNaN(n));
    } else if (column.formula === 'a1×a2') {
        parts = (input?.factors || []).map(factor => parseFloat(String(factor))).filter(n => !isNaN(n));
    } else if (column.inputType === 'clicker') {
        if (column.isMultiSelect) {
            multiOptionIds = input?.multiOptionIds || [];
            parts = syncPartsFromIds(column, multiOptionIds);
        } else {
            optionId = input?.optionId;
            parts = optionId ? syncPartsFromIds(column, [optionId]) : [];
        }
    } else {
        const rawValue = input?.value !== undefined ? input.value : value;
        const number = parseFloat(String(rawValue));
        if (!isNaN(number)) parts = [number];
    }

    // PeerJS encodes present undefined properties as null, not as missing keys.
    return {
        parts,
        ...(optionId !== undefined ? { optionId } : {}),
        ...(multiOptionIds !== undefined ? { multiOptionIds } : {}),
    };
};

/** Change stored inputs only; the session manager or room runtime derives the result. */
export const applyScoreInputValue = (
    session: GameSession,
    column: ScoreColumn,
    playerId: string,
    value: ScoreInputValue | null | undefined,
): GameSession => {
    // Normalize only after finding a target, and only once for shared input.
    let normalizedValue: ScoreValue | undefined;
    let needsOwnMultiOptionIds = false;
    return {
        ...session,
        players: session.players.map(player => {
            if (!column.isShared && player.id !== playerId) return player;
            const scores = { ...player.scores };
            if (value === undefined || value === null) {
                delete scores[column.id];
            } else if (!normalizedValue) {
                normalizedValue = toScoreValue(column, value);
                // Supplied IDs were already shared; fallback empty lists were player-owned.
                needsOwnMultiOptionIds = normalizedValue.multiOptionIds !== undefined
                    && !(typeof value === 'object' && value.multiOptionIds);
                scores[column.id] = normalizedValue;
            } else {
                // Each player must still own a separate score and parts array.
                scores[column.id] = {
                    ...normalizedValue, parts: [...normalizedValue.parts],
                    ...(needsOwnMultiOptionIds ? { multiOptionIds: [] } : {}),
                };
            }
            return { ...player, scores };
        }),
    };
};
