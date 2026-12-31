import { FLAT_TILES } from '../angles';
import type { PhotoGame, Scoreboard } from '../photoGame';
import { fillTiles, missesCards, scoreTiles } from './fillTiles';
import { KINDS } from './kinds';
import { askTile } from './questions';
import { readTiles } from './readTiles';
import { drawTiles, tilePoints } from './tilePicture';
import type { Tile } from './tiles';

const lying = (tiles: Tile[]) => tiles.filter(tile => !tile.gone);
const scoresOf = (tiles: Tile[], { session, template }: Scoreboard) => scoreTiles(session, template, lying(tiles));

/** Tiles laid loosely on the table. The scoring cards are the ones chosen on the scoreboard. */
export const cascadia: PhotoGame<Tile[]> = {
    camera: FLAT_TILES,
    kinds: KINDS,
    intro: 'introTiles',
    isIncomplete: (session, template) => missesCards(scoreTiles(session, template, [])),
    read: async ({ reader, first }) => ({ reading: await readTiles(reader, first), shots: [first] }),
    points: (tiles, board) => tilePoints(scoresOf(tiles, board)),
    fill: (tiles, { session, template }, playerId) => fillTiles(session, template, playerId, lying(tiles)),
    draw: (tiles, _view, photo, board, wide) => drawTiles(photo, tiles, scoresOf(tiles, board), wide),
    ask: askTile,
};
