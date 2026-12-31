import type { GameSession, PhotoScores } from '../../types';
import { calculateScoreSession } from '../../utils/sessionScoring';
import type { PhotoGame, Scoreboard } from './photoGame';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Brings a player's scores from an earlier reading of the photo to the corrected one. Only columns whose points
 * change are written: what the player entered or adjusted elsewhere since then stays.
 */
export function correctScores(game: PhotoGame, { session, template, isFixed }: Scoreboard, scores: PhotoScores, reading: unknown): GameSession {
    const { playerId } = scores;
    const playerOf = (filled: GameSession) => filled.players.find(player => player.id === playerId)!;
    const before = playerOf(game.fill(scores.reading, { session: { ...session, enabledModeIds: scores.modes }, template, isFixed }, playerId));
    const filled = game.fill(reading, { session, template, isFixed }, playerId);
    const after = playerOf(filled);
    return calculateScoreSession({
        ...filled,
        players: session.players.map(player => {
            if (player.id !== playerId) return player;
            const entries = { ...player.scores };
            for (const id of new Set([...Object.keys(before.scores), ...Object.keys(after.scores)])) {
                if (same(before.scores[id], after.scores[id])) continue;
                if (after.scores[id]) entries[id] = after.scores[id];
                else delete entries[id];
            }
            const bonus = (after.bonusScore ?? 0) - (before.bonusScore ?? 0);
            return { ...player, scores: entries, ...(bonus ? { bonusScore: (player.bonusScore ?? 0) + bonus } : {}) };
        }),
    }, template);
}
