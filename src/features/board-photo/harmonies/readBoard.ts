import { ABOVE } from '../angles';
import { PhotoProblem } from '../photoGame';
import type { GridReading, PhotoReader, ReaderWorker } from '../photoReader';
import type { Point } from '../pictureParts';
import type { Shot } from '../shots';
import { allowedCell, type BoardReading } from './rules';

interface CellReading {
    faces: string[];
    heights: number[];
    doubt: boolean[];
    top: Point[];
    /** What every cell might be, the likeliest first. */
    more: string[][];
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

interface Part {
    shot: Shot;
    grid: GridReading;
    cards?: unknown;
}

const gridOf = async (reader: ReaderWorker, shot: Shot) =>
    (await reader.ask('final', { keep: !!shot.pose, pose: shot.pose, way: 'second' }, shot.board)).data as GridReading;

const cardsOf = async (reader: ReaderWorker, { shot, grid }: Part) =>
    (await reader.ask('cards', { pose: [grid.side, grid.pose, grid.size] }, shot.full)).data;

const cellsOf = async (reader: ReaderWorker) => (await reader.ask('stacks')).data as CellReading;

/**
 * Reads one board from one or two photos. The first is read while the player may still take the second;
 * `second` settles once that is decided. A photo from above shows no heights and is read for the cards alone,
 * if the other one shows them.
 */
export async function readBoard(
    reader: PhotoReader, first: Shot, second: Promise<Shot | null>, onGrid: (grid: GridReading) => void,
): Promise<BoardResult> {
    const { main } = reader;
    let one: Part = { shot: first, grid: await gridOf(main, first) };
    onGrid(one.grid);

    if (!one.grid.found) {
        const again = await second;
        if (!again) throw new PhotoProblem('board');
        one = { shot: again, grid: await gridOf(main, again) };
        if (!one.grid.found) throw new PhotoProblem('board');
        second = Promise.resolve(null);
    }

    const flat = one.grid.tilt < ABOVE;
    let cells = flat ? undefined : cellsOf(main);
    cells?.catch(() => undefined);
    const other = await second;
    const readOne = async () => {
        cells ??= cellsOf(main);
        const [read, cards] = await Promise.all([cells, reader.withSecond(by => cardsOf(by, one))]);
        return finish(main, read, [{ ...one, cards }]);
    };
    if (!other) return readOne();

    return reader.withSecond(async by => {
        // One reader keeps only its last photo: without a second reader the first photo has to be read now.
        if (by === main) cells ??= cellsOf(main);
        const two: Part = { shot: other, grid: await gridOf(by, other) };
        if (!two.grid.found) return readOne();
        if (two.grid.side !== one.grid.side) throw new PhotoProblem('sides');
        const twoFlat = two.grid.tilt < ABOVE;

        if (flat !== twoFlat) {
            // The slanted photo gives the board; both give cards.
            const slanted = flat ? two : one;
            const above = flat ? one : two;
            const read = flat ? cellsOf(by) : cells!;
            // Each photo's cards by the reader that knows it, after the board where the same one reads both.
            const [result, a, b] = await Promise.all([
                read,
                read.then(() => cardsOf(flat ? by : main, slanted)),
                cardsOf(flat ? main : by, above),
            ]);
            return finish(main, result, [{ ...slanted, cards: a }, { ...above, cards: b }]);
        }

        cells ??= cellsOf(main);
        const [, handed, a, b] = await Promise.all([
            cells,
            by.ask('stacks', { more: true, export: by !== main }),
            cardsOf(main, one),
            cardsOf(by, two),
        ]);
        if (handed.read) main.tell('take', { read: handed.read });
        const swap = !one.grid.oblique && two.grid.tilt > one.grid.tilt ? 1 : 0;
        const pair = (await main.ask('pair', { on: swap })).data as PairReading;
        if (!pair.same) throw new PhotoProblem('sides');
        const parts = [{ ...one, cards: a }, { ...two, cards: b }];
        return finish(main, pair, pair.on ? parts.reverse() : parts);
    });
}

/** The board with the cards of both photos, as it lies on the first of them. */
async function finish(main: ReaderWorker, cells: CellReading, parts: Part[]): Promise<BoardResult> {
    const { faces, heights, doubt, more } = cells;
    const board = (await main.ask('score', {
        read: { faces, heights, doubt },
        tables: parts.map(part => part.cards),
        poses: parts.map(({ grid }) => [grid.side, grid.pose, grid.size]),
    })).data as BoardReading;
    board.cells = board.cells.map((cell, i) => allowedCell({ ...cell, more: more[i] }));
    const shown = parts.slice(0, board.cards.some(card => card.out) ? 2 : 1);
    return {
        reading: { board, views: shown.map(({ grid }, n) => ({ hexes: grid.hexes, tops: n ? null : cells.top })) },
        shots: shown.map(part => part.shot),
    };
}
