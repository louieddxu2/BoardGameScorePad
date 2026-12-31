import { applyScoreInputValue } from '../../../components/session/scoreInputUpdate';
import type { GameSession, GameTemplate, Player } from '../../../types';
import { isSumPartsFormula } from '../../../utils/scoreColumnFormula';
import { getScoringTemplate } from '../../../utils/scoreboardModes';
import { calculateScoreSession } from '../../../utils/sessionScoring';
import { PER_NEIGHBOUR } from './crescendo';
import { totalOf, type ScoreReading } from './scorePicture';

/** What a column takes: every score by itself, how many scored, how many cells the longest one has, or how many neighbours counted. */
type Entry = 'parts' | 'count' | 'length' | 'neighbours';

/** Which kind of score goes to which column of the official scoreboard, by ID; some sides of the board have a column of their own. Points of spirit cards have no column and end up in the total adjustment. */
const COLUMNS: Record<string, { columns: string[]; entry: Entry }> = {
    tree: { columns: ['landscape', 'BgsNkcOe'], entry: 'parts' },
    mountain: { columns: ['animals'], entry: 'parts' },
    field: { columns: ['c323392c-896a-4112-9186-1fcb8ac83cf9', 'ZHrny2cL'], entry: 'count' },
    building: { columns: ['7f170c04-1b93-4cd4-8a40-a6f109c5a2aa', 'DTvOnBFJ'], entry: 'count' },
    river: { columns: ['426c647a-0521-4bd0-9744-7c6cb6c84f87'], entry: 'length' },
    island: { columns: ['8bdc9128-38dc-4dc5-b46f-4678e9b107e0'], entry: 'count' },
    whisper: { columns: ['mZG1p7Ot'], entry: 'parts' },
    sanctuary: { columns: ['VdRnuiSX'], entry: 'neighbours' },
    card: { columns: ['693fa3df-cbef-4645-a3d2-bc260e97dabf'], entry: 'parts' },
};

const isTimes = (formula: string) => formula.startsWith('a1×c') || /^a1×\d/.test(formula);
const FITS: Record<Entry, (formula: string) => boolean> = {
    parts: isSumPartsFormula,
    count: isTimes,
    neighbours: isTimes,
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
    if (entry === 'neighbours') return scored.reduce((sum, item) => sum + item.points, 0) / PER_NEIGHBOUR;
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
    for (const [kind, { columns: ids, entry }] of Object.entries(COLUMNS)) {
        const column = columns.find(candidate => ids.includes(candidate.id));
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
