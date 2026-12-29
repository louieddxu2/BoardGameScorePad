import { applyScoreInputValue } from '../../../components/session/scoreInputUpdate';
import type { GameSession, GameTemplate } from '../../../types';
import { isSumPartsFormula } from '../../../utils/scoreColumnFormula';
import { getScoringTemplate } from '../../../utils/scoreboardModes';
import { calculateScoreSession } from '../../../utils/sessionScoring';
import { scoreCard } from './cards';
import { ANIMALS, Board, LANDS, largestLand, type Animal, type Group, type Land, type Tile } from './tiles';

const LAND_COLUMNS: Record<string, Land> = {
    '5e2dc996-fb34-40ef-ac48-7f28f1374e30': 'm',
    'cfcf82ca-e0ce-4bc8-abb3-14c7dfdfb7bd': 'f',
    'de60965d-ca07-462e-bed9-815dc62c6535': 'p',
    '8ca1edb1-0e79-4e09-9872-31b043c75ed7': 'w',
    'ca6aa12c-9bcf-470d-bcf0-3fb026714f2d': 'r',
};
/** The column of every scoring card. */
const CARD_COLUMNS: Record<string, string> = {
    '8k7U4KzA': 'bA', pCCoXIMi: 'bB', OtVlGbRd: 'bC', gQTCwkq2: 'bD',
    GRtEZQu1: 'eA', jwVZPZpV: 'eB', '9LPjH7D8': 'eC', '78JNQe9r': 'eD',
    IMZfmRyg: 'sA', rO6SgjxB: 'sB', OVAdka07: 'sC', yuQhluz3: 'sD',
    '1gupGyM7': 'hA', irEC42FT: 'hB', bS6y7yjT: 'hC', '4gcLT3ou': 'hD',
    zN6iwt3C: 'xA', LTmXPQ6Y: 'xB', '9wZuPGKQ': 'xC', ToN7zTJX: 'xD',
};

export interface TileScores {
    lands: Record<Land, number[]>;
    /** Only the animals whose scoring card is chosen. */
    animals: Partial<Record<Animal, Group[]>>;
}

const columnsOf = (session: GameSession, template: GameTemplate) =>
    getScoringTemplate(template, session.enabledModeIds).columns.filter(column => !column.isShared);

export function scoreTiles(session: GameSession, template: GameTemplate, tiles: Tile[]): TileScores {
    const board = new Board(tiles);
    const cards = columnsOf(session, template).flatMap(({ id }) => CARD_COLUMNS[id] ?? []);
    return {
        lands: Object.fromEntries(LANDS.map(land => [land, largestLand(board, land)])) as TileScores['lands'],
        animals: Object.fromEntries(cards.map(card => [card[0], scoreCard(board, card).groups])),
    };
}

/** An animal without a card the reader knows stays as the player entered it. */
export const missesCards = ({ animals }: TileScores) => ANIMALS.some(animal => !animals[animal]);

/** Fills in the lands and the animals whose scoring card is chosen; everything else is left as it is. */
export function fillTiles(session: GameSession, template: GameTemplate, playerId: string, tiles: Tile[]): GameSession {
    const board = new Board(tiles);
    let next = session;
    for (const column of columnsOf(session, template)) {
        const land = LAND_COLUMNS[column.id];
        const card = CARD_COLUMNS[column.id];
        if (land && column.formula === 'a1') {
            next = applyScoreInputValue(next, column, playerId, largestLand(board, land).length);
        } else if (card) {
            const { groups, count } = scoreCard(board, card);
            next = applyScoreInputValue(next, column, playerId, isSumPartsFormula(column.formula)
                ? { history: groups.length ? groups.map(({ points }) => String(points)) : ['0'] } : count);
        }
    }
    return calculateScoreSession(next, template);
}
