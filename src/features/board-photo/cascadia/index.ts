import { FLAT_TILES } from '../angles';
import type { PhotoGame } from '../photoGame';
import { fillTiles, missesCards, scoreTiles } from './fillTiles';
import { KINDS } from './kinds';
import { readTiles } from './readTiles';

/** Tiles laid loosely on the table. The scoring cards are the ones chosen on the scoreboard. */
export const cascadia: PhotoGame = {
    camera: FLAT_TILES,
    kinds: KINDS,
    intro: 'introTiles',
    isIncomplete: (session, template) => missesCards(scoreTiles(session, template, [])),
    async read({ reader, first, now }) {
        const { tiles, ...shown } = await readTiles(reader, first, found => {
            const { session, template } = now();
            return scoreTiles(session, template, found);
        });
        return { ...shown, fill: (session, template, playerId) => fillTiles(session, template, playerId, tiles) };
    },
};
