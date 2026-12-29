import { applyScoreInputValue } from '../../components/session/scoreInputUpdate';
import type { GameSession, GameTemplate, Player } from '../../types';
import { isSumPartsFormula } from '../../utils/scoreColumnFormula';
import { getScoringTemplate } from '../../utils/scoreboardModes';
import { calculateScoreSession } from '../../utils/sessionScoring';
import type { ReaderGame } from './photoReader';
import { totalOf, type ScoreReading } from './scorePicture';

/** What a column takes: every score by itself, how many scored, or how many cells the longest one has. */
type Entry = 'parts' | 'count' | 'length';

/** Boards the reader knows, by BGG id: which kind of score goes to which column of the official scoreboard. */
const BOARDS: Record<string, Record<string, { column: string; entry: Entry }>> = {
    // Harmonies. Points of spirit cards have no column and end up in the total adjustment.
    '414317': {
        tree: { column: 'landscape', entry: 'parts' },
        mountain: { column: 'animals', entry: 'parts' },
        field: { column: 'c323392c-896a-4112-9186-1fcb8ac83cf9', entry: 'count' },
        building: { column: '7f170c04-1b93-4cd4-8a40-a6f109c5a2aa', entry: 'count' },
        river: { column: '426c647a-0521-4bd0-9744-7c6cb6c84f87', entry: 'length' },
        island: { column: '8bdc9128-38dc-4dc5-b46f-4678e9b107e0', entry: 'count' },
        card: { column: '693fa3df-cbef-4645-a3d2-bc260e97dabf', entry: 'parts' },
    },
};

/** The game whose boards the reader knows, by BGG id. */
const GAMES: Record<string, ReaderGame> = { '414317': 'harmonies', '295947': 'cascadia' };

export const gameOf = (template: GameTemplate): ReaderGame | undefined => GAMES[template.bggId ?? ''];

export const hasScores = (player: Player) => Object.keys(player.scores).length > 0 || !!player.bonusScore;

const FITS: Record<Entry, (formula: string) => boolean> = {
    parts: isSumPartsFormula,
    count: formula => formula.startsWith('a1×c') || /^a1×\d/.test(formula),
    length: formula => formula === 'f1(a1)',
};

/** Points of every kind that has its own entry in a column; a kind not on this side of the board is null. */
function entryFor(kind: string, entry: Entry, { side, items, cards }: ScoreReading) {
    if (kind === (side === 'B' ? 'river' : 'island')) return null;
    if (kind === 'card') {
        return { history: cards.filter(card => !card.spirit && card.score).map(card => String(card.score)) };
    }
    const scored = items.filter(item => item.kind === kind && item.points);
    if (entry === 'parts') return { history: scored.map(item => String(item.points)) };
    if (entry === 'count') return scored.length;
    return Math.max(0, ...items.filter(item => item.kind === kind).map(item => item.cells.length));
}

/**
 * Replaces one player's scores with what was read. Whatever the columns do not hold (spirit cards, or a changed
 * scoreboard) goes to the total adjustment, so that the total is always the one on the picture.
 */
export function fillScores(session: GameSession, template: GameTemplate, playerId: string, reading: ScoreReading): GameSession {
    const { columns } = getScoringTemplate(template, session.enabledModeIds);
    let next: GameSession = {
        ...session,
        players: session.players.map(player => player.id === playerId ? { ...player, bonusScore: 0 } : player),
    };
    for (const [kind, { column: id, entry }] of Object.entries(BOARDS[template.bggId ?? ''] ?? {})) {
        const column = columns.find(candidate => candidate.id === id);
        if (!column || column.isShared || !FITS[entry](column.formula)) continue;
        const value = entryFor(kind, entry, reading);
        next = applyScoreInputValue(next, column, playerId,
            value && typeof value === 'object' && !value.history.length ? { history: ['0'] } : value);
    }
    next = calculateScoreSession(next, template);
    const filled = next.players.find(player => player.id === playerId)?.totalScore ?? 0;
    const bonusScore = totalOf(reading) - filled;
    return calculateScoreSession({
        ...next,
        players: next.players.map(player => player.id === playerId ? { ...player, bonusScore } : player),
    }, template);
}
