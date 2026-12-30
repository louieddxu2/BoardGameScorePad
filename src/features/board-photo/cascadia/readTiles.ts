import type { PhotoReader } from '../photoReader';
import { PhotoProblem } from '../readBoard';
import type { Shot } from '../shots';
import type { TileScores } from './fillTiles';
import { drawTiles, tilePoints } from './tilePicture';
import type { Tile } from './tiles';

export interface TileResult {
    tiles: Tile[];
    /** null: this animal has no scoring card chosen. */
    points: [string, number | null][];
    pictures: HTMLCanvasElement[];
    doubts: number;
}

/** Reads the tiles of one player from one photo. */
export async function readTiles({ main }: PhotoReader, shot: Shot, score: (tiles: Tile[]) => TileScores): Promise<TileResult> {
    const { found, tiles } = (await main.ask('tiles', { pose: shot.pose }, shot.board)).data as { found: boolean; tiles: Tile[] };
    if (!found) throw new PhotoProblem('board');
    const scores = score(tiles);
    const { canvas, doubts } = await drawTiles(shot.full, tiles, scores);
    return { tiles, points: tilePoints(scores), pictures: [canvas], doubts };
}
