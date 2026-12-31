import { ABOVE } from '../angles';
import { PhotoProblem } from '../photoGame';
import type { GridReading, PhotoReader, ReaderWorker } from '../photoReader';
import type { Point } from '../pictureParts';
import type { Shot } from '../shots';
import type { Modules } from './modules';
import { allowedCell, type BoardReading } from './rules';

interface CellReading {
    faces: string[];
    heights: number[];
    doubt: boolean[];
    top: Point[];
    /** What every cell might be, the likeliest first. */
    more: string[][];
    /** With the expansion: what speaks for every stack, and the whisper cubes. Handed back to the reader with the cards. */
    proof?: unknown;
    whispers?: unknown;
}

interface PairReading extends CellReading {
    same: boolean;
    /** The photo the result is drawn on. */
    on: number;
}

/** A board with where it lies in the photo that is shown, and in the other one when some cards are only there. */
export interface PhotographedBoard {
    board: BoardReading;
    /** `tops`: where the top face of every cell was seen. Shares of the photo. */
    views: { hexes: Point[][]; tops: Point[] | null }[];
}

export interface BoardResult {
    reading: PhotographedBoard;
    /** The photo of every view. */
    shots: Shot[];
}

/** What the reader has to know of the expansion; ignored without it. */
interface Parts { tiles: boolean; whispers: boolean }

interface Part {
    shot: Shot;
    grid: GridReading;
    cards?: unknown;
}

/** Share of the photo along its edge. */
const EDGE = 0.02;

const gridOf = async (reader: ReaderWorker, shot: Shot, side?: string) =>
    (await reader.ask('final', { side, keep: !!shot.pose, pose: shot.pose, way: 'second' }, shot.board)).data as GridReading;

const cardsOf = async (reader: ReaderWorker, { shot, grid }: Part, parts?: Parts) =>
    (await reader.ask('cards', { parts, pose: [grid.side, grid.pose, grid.size] }, shot.full)).data;

const cellsOf = async (reader: ReaderWorker, parts?: Parts) => (await reader.ask('stacks', { parts })).data as CellReading;

/**
 * Reads one board from one or two photos. The first is read while the player may still take the second;
 * `second` settles once that is decided. A photo from above shows no heights and is read for the cards alone,
 * if the other one shows them. `side`: which one is said to be in play, where that is known.
 */
export async function readBoard(
    reader: PhotoReader, first: Shot, second: Promise<Shot | null>, onGrid: (grid: GridReading) => void,
    modules?: Modules, side?: string,
): Promise<BoardResult> {
    const { main } = reader;
    const using = modules && { tiles: modules.sanctuaries, whispers: modules.whispers };
    let one: Part = { shot: first, grid: await gridOf(main, first, side) };
    onGrid(one.grid);

    if (!one.grid.found) {
        const again = await second;
        if (!again) throw new PhotoProblem('board');
        one = { shot: again, grid: await gridOf(main, again, side) };
        if (!one.grid.found) throw new PhotoProblem('board');
        second = Promise.resolve(null);
    }

    const flat = one.grid.tilt < ABOVE;
    let cells = flat ? undefined : cellsOf(main, using);
    cells?.catch(() => undefined);
    const other = await second;
    const readOne = async () => {
        cells ??= cellsOf(main, using);
        const [read, cards] = await Promise.all([cells, reader.withSecond(by => cardsOf(by, one, using))]);
        return finish(main, modules, read, [{ ...one, cards }]);
    };
    if (!other) return readOne();

    return reader.withSecond(async by => {
        // One reader keeps only its last photo: without a second reader the first photo has to be read now.
        if (by === main) cells ??= cellsOf(main, using);
        const two: Part = { shot: other, grid: await gridOf(by, other, side) };
        if (!two.grid.found) return readOne();
        if (two.grid.side !== one.grid.side) throw new PhotoProblem('sides');
        const twoFlat = two.grid.tilt < ABOVE;

        if (flat !== twoFlat) {
            // The slanted photo gives the board; both give cards.
            const slanted = flat ? two : one;
            const above = flat ? one : two;
            const read = flat ? cellsOf(by, using) : cells!;
            // Each photo's cards by the reader that knows it, after the board where the same one reads both.
            const [result, a, b] = await Promise.all([
                read,
                read.then(() => cardsOf(flat ? by : main, slanted, using)),
                cardsOf(flat ? main : by, above, using),
            ]);
            return finish(main, modules, result, [{ ...slanted, cards: a }, { ...above, cards: b }]);
        }

        cells ??= cellsOf(main, using);
        const [, handed, a, b] = await Promise.all([
            cells,
            by.ask('stacks', { parts: using, more: true, export: by !== main }),
            cardsOf(main, one, using),
            cardsOf(by, two, using),
        ]);
        if (handed.read) main.tell('take', { read: handed.read });
        const swap = !one.grid.oblique && two.grid.tilt > one.grid.tilt ? 1 : 0;
        const pair = (await main.ask('pair', { on: swap })).data as PairReading;
        if (!pair.same) throw new PhotoProblem('sides');
        const parts = [{ ...one, cards: a }, { ...two, cards: b }];
        return finish(main, modules, pair, pair.on ? parts.reverse() : parts);
    });
}

/** The board with the cards of both photos, as it lies on the first of them. */
async function finish(main: ReaderWorker, modules: Modules | undefined, cells: CellReading, parts: Part[]): Promise<BoardResult> {
    const { faces, heights, doubt, more, proof, whispers } = cells;
    const board = (await main.ask('score', {
        read: { faces, heights, doubt, proof, whispers },
        tables: parts.map(part => part.cards),
        poses: parts.map(({ grid }) => [grid.side, grid.pose, grid.size]),
    })).data as BoardReading;
    board.cells = board.cells.map((cell, i) => allowedCell({ ...cell, more: more[i] }));
    if (modules) board.modules = modules;
    // A card cut off before its number tells nothing; at the edge other things are taken for one as well.
    board.cards = board.cards.filter(({ score, name, mid }) => score != null || name || mid.every(v => v > EDGE && v < 1 - EDGE));
    const shown = parts.slice(0, board.cards.some(card => card.out) ? 2 : 1);
    return {
        reading: { board, views: shown.map(({ grid }, n) => ({ hexes: grid.hexes, tops: n ? null : cells.top })) },
        shots: shown.map(part => part.shot),
    };
}
