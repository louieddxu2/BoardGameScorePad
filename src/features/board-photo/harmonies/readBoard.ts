import { ABOVE } from '../angles';
import { PhotoProblem } from '../photoGame';
import type { GridReading, PhotoReader, ReaderWorker } from '../photoReader';
import type { Shot } from '../shots';
import { drawScores, pointRows, type ScoreReading } from './scorePicture';

interface CellReading {
    faces: string[];
    heights: number[];
    doubt: boolean[];
    top: [number, number][];
}

interface PairReading extends CellReading {
    same: boolean;
    /** The photo the result is drawn on. */
    on: number;
}

export interface BoardResult {
    reading: ScoreReading;
    points: [string, number][];
    /** The photo with every score on it, and the other photo when some cards are only there. */
    pictures: HTMLCanvasElement[];
    /** Places marked with a question. */
    doubts: number;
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

/** Points of everything, written on the first of the photos. */
async function finish(main: ReaderWorker, cells: CellReading, parts: Part[]): Promise<BoardResult> {
    const { faces, heights, doubt } = cells;
    const reading = (await main.ask('score', {
        read: { faces, heights, doubt },
        tables: parts.map(part => part.cards),
        poses: parts.map(({ grid }) => [grid.side, grid.pose, grid.size]),
    })).data as ScoreReading;
    const [shown, other] = parts;
    const picture = await drawScores(shown.shot.full, shown.grid.hexes, cells.top, reading);
    const pictures = [picture.canvas];
    const elsewhere = reading.cards.filter(card => card.out);
    if (elsewhere.length && other) {
        const rest = { ...reading, items: [], cards: elsewhere.map(card => ({ ...card, out: false })) };
        pictures.push((await drawScores(other.shot.full, other.grid.hexes, null, rest)).canvas);
    }
    return { reading, points: pointRows(reading), pictures, doubts: picture.doubts };
}
