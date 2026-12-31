import type { PhotoReader } from '../photoReader';
import { PhotoProblem } from '../photoGame';
import type { Shot } from '../shots';
import type { Tile } from './tiles';

/** Reads the tiles of one player from one photo. */
export async function readTiles({ main }: PhotoReader, shot: Shot): Promise<Tile[]> {
    const { found, tiles } = (await main.ask('tiles', { pose: shot.pose }, shot.board)).data as { found: boolean; tiles: Tile[] };
    if (!found) throw new PhotoProblem('board');
    return tiles;
}
