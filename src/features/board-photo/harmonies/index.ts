import { STACKS } from '../angles';
import type { PhotoGame } from '../photoGame';
import { fillScores } from './fillBoard';
import { KINDS } from './kinds';
import { readBoard } from './readBoard';

/** A printed board with stacks of discs, and the cards beside it. */
export const harmonies: PhotoGame = {
    camera: STACKS,
    kinds: KINDS,
    intro: 'intro',
    async read({ reader, first, second, onGrid }) {
        const { reading, ...shown } = await readBoard(reader, first, second, onGrid);
        return { ...shown, fill: (session, template, playerId) => fillScores(session, template, playerId, reading) };
    },
};
