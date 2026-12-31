import { STACKS } from '../angles';
import type { PhotoGame } from '../photoGame';
import { fillScores } from './fillBoard';
import { KINDS } from './kinds';
import { modulesOf, onSide, sideOf } from './modules';
import { askBoard } from './questions';
import { readBoard, type PhotographedBoard } from './readBoard';
import { scoreBoard } from './rules';
import { drawScores, pointRows } from './scorePicture';

/** A printed board with stacks of discs, and the cards beside it. */
export const harmonies: PhotoGame<PhotographedBoard> = {
    camera: STACKS,
    kinds: KINDS,
    intro: 'intro',
    read: ({ reader, first, second, onGrid, board: { session, template } }) =>
        readBoard(reader, first, second, onGrid, modulesOf(session, template), sideOf(session, template)),
    points: ({ board }) => pointRows(scoreBoard(board)),
    fill: ({ board }, { session, template, isFixed }, playerId) =>
        fillScores(isFixed ? session : onSide(session, template, board.side), template, playerId, scoreBoard(board)),
    draw({ board, views }, view, photo) {
        const { hexes, tops } = views[view];
        const scored = scoreBoard(board);
        if (!view) return drawScores(photo, hexes, tops, scored);
        // The other photo, for the cards that are only there.
        const drawing = drawScores(photo, hexes, tops, {
            ...scored, items: [], tiles: [], cells: scored.cells.map(cell => ({ ...cell, doubt: false, whisperDoubt: false })), cards: scored.cards.map(card => ({ ...card, out: !card.out })),
        });
        return { ...drawing, spots: drawing.spots.filter(({ key }) => key.startsWith('card')) };
    },
    ask: askBoard,
};
