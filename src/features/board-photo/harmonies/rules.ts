import type { Point } from '../pictureParts';
import { coloursOf, PER_NEIGHBOUR, rulesOf, WHISPER } from './crescendo';
import type { Modules } from './modules';

/** The rules of Harmonies: what everything on a player's board earns. */

/** Water, field, building, tree, stone and trunk: the colour on top of a stack. */
export const COLOURS = ['B', 'Y', 'S', 'N', 'G', 'R'] as const;
export type Colour = typeof COLOURS[number];
/** How high each colour can end up on top. */
export const HIGHEST: Record<Colour, number> = { B: 1, Y: 1, S: 3, N: 2, G: 3, R: 2 };
export const EMPTY = '.';
/** `.`, or colour and height such as `G3`. */
export const isAllowed = (stack: string) => stack === EMPTY || Number(stack[1]) <= HIGHEST[stack[0] as Colour];

export interface Cell {
    /** The colour on top; `.`: an empty cell. */
    f: string;
    h: number;
    doubt: boolean;
    /** What it might be, the likeliest first: `.`, or colour and height such as `G3`. */
    more?: string[];
    /** A sanctuary, finished (four high) or begun, from the top down. It is no landscape: only its top counts, for its neighbours. */
    stack?: string;
    /** A whisper cube: 1 by itself, 2 beside another cube. */
    whisper?: number;
    whisperDoubt?: boolean;
}

/** The reader knows no rules. A stack it sees that cannot be, such as one of four, gives way to the likeliest that can, and stays uncertain. */
export function allowedCell(cell: Cell): Cell {
    if (cell.stack || isAllowed(`${cell.f}${cell.h || ''}`)) return cell;
    const other = cell.more?.find(isAllowed);
    return other ? { ...cell, f: other[0], h: Number(other[1] ?? 0), doubt: true } : { ...cell, doubt: true };
}

export interface Card {
    score: number | null;
    sure: boolean;
    more?: number[];
    /** Only in the other photo. */
    out?: boolean;
    quad: Point[];
    mid: Point;
    down: Point;
    /** A spirit card; it counts once it is in play. */
    name?: string;
    placed?: boolean;
}

/** A board as it lies on the table. Places are shares of the photo. */
export interface BoardReading {
    side: string;
    /** Neighbours of every cell. */
    near: number[][];
    cells: Cell[];
    cards: Card[];
    /** Sanctuary tiles beside the board, on the photo that is shown, with the stack each asks for. Corners from the top left on. */
    tiles?: { stack: string; quad: Point[] }[];
    /** With the expansion: what of it is in play. */
    modules?: Modules;
}

export interface Item {
    kind: string;
    cells: number[];
    points: number;
}

const BY_HEIGHT = [0, 1, 3, 7];
const RIVER = [0, 0, 2, 5, 8, 11, 15];

/** Spirit cards: points of every stack by its height, or of every group from a smallest size on. */
export const SPIRITS: Record<string, { colour: Colour; heights?: Record<number, number>; from?: number; points?: number[] }> = {
    grey2: { colour: 'S', heights: { 2: 4, 3: 4 } },
    grey3: { colour: 'S', heights: { 1: 3, 2: 3, 3: 1 } },
    green2: { colour: 'G', heights: { 2: 4, 3: 4 } },
    green3: { colour: 'G', heights: { 1: 3, 2: 3, 3: 1 } },
    blue1: { colour: 'B', heights: { 1: 2 } },
    blue2: { colour: 'B', from: 2, points: [7] },
    red1: { colour: 'R', from: 1, points: [4] },
    red2: { colour: 'R', from: 2, points: [6] },
    yellow1: { colour: 'Y', from: 1, points: [5] },
    yellow3: { colour: 'Y', from: 1, points: [2, 2, 10] },
};

/** What a cell counts as in the landscape: a sanctuary is none of it. */
const landOf = (cells: Cell[]) => cells.map(({ f, stack }) => stack ? '' : f);

function groupsOf(cells: number[], near: number[][]) {
    const left = new Set(cells);
    return cells.flatMap(first => {
        if (!left.delete(first)) return [];
        const group = [first];
        for (const i of group) for (const j of near[i]) if (left.delete(j)) group.push(j);
        return [group];
    });
}

/** The longest of the shortest ways between two water cells. */
function riverOf(land: string[], near: number[][]) {
    let best: number[] = [];
    land.forEach((f, start) => {
        if (f !== 'B') return;
        const back = new Map<number, number | null>([[start, null]]);
        let last = start;
        for (const i of back.keys()) {
            last = i;
            for (const j of near[i]) if (land[j] === 'B' && !back.has(j)) back.set(j, i);
        }
        const way: number[] = [];
        for (let i: number | null = last; i !== null; i = back.get(i)!) way.push(i);
        if (way.length > best.length) best = way;
    });
    return best;
}

function itemsOf({ side, near, cells }: BoardReading): Item[] {
    const all = cells.map((_, i) => i);
    const land = landOf(cells);
    const rules = rulesOf(side);
    /** On board D, dry ground counts for nothing unless water lies beside it. */
    const isFertile = (i: number) => !rules.wet || rules.wet.includes(i) || near[i].some(j => land[j] === 'B');
    const items = all.flatMap((i): Item[] => {
        const { h, stack, whisper } = cells[i];
        const around = near[i].map(j => cells[j].f);
        const own: Item[] = whisper ? [{ kind: 'whisper', cells: [i], points: WHISPER[whisper] }] : [];
        const colours = stack && coloursOf(stack);
        if (colours) own.push({ kind: 'sanctuary', cells: [i], points: PER_NEIGHBOUR * around.filter(c => colours.includes(c)).length });
        if (land[i] === 'G') own.push({ kind: 'tree', cells: [i], points: isFertile(i) ? rules.tree[Math.min(h, 3)] : 0 });
        if (land[i] === 'S') own.push({ kind: 'mountain', cells: [i], points: near[i].some(j => land[j] === 'S') ? BY_HEIGHT[Math.min(h, 3)] : 0 });
        if (land[i] === 'R') own.push({ kind: 'building', cells: [i], points: h === 2 && new Set(around.filter(c => c !== EMPTY)).size >= rules.around ? rules.building : 0 });
        return own;
    });
    for (const group of groupsOf(all.filter(i => land[i] === 'Y'), near)) {
        items.push({ kind: 'field', cells: group, points: group.length > 1 && group.some(isFertile) ? rules.field : 0 });
    }
    if (side === 'B') {
        return [...items, ...groupsOf(all.filter(i => land[i] !== 'B'), near).map(group => ({ kind: 'island', cells: group, points: 5 }))];
    }
    const way = riverOf(land, near);
    return way.length ? [...items, { kind: 'river', cells: way, points: RIVER[way.length] ?? 15 + 4 * (way.length - 6) }] : items;
}

/** What a spirit card in play adds; a building is a red token on another one. */
function spiritItems({ name, placed }: Card, { cells, near }: BoardReading): Item[] {
    const rule = SPIRITS[name!];
    if (!placed || !rule) return [];
    const own = landOf(cells).flatMap((f, i) => f === rule.colour && (f !== 'R' || cells[i].h === 2) ? [i] : []);
    if (rule.heights) return own.flatMap(i => rule.heights![cells[i].h] ? [{ kind: 'spirit', cells: [i], points: rule.heights![cells[i].h] }] : []);
    const { from = 1, points = [] } = rule;
    return groupsOf(own, near).filter(group => group.length >= from)
        .map(group => ({ kind: 'spirit', cells: group, points: points[Math.min(group.length - from, points.length - 1)] }));
}

/** The board with everything it earns; a spirit card has the points it adds. */
export function scoreBoard(reading: BoardReading) {
    const items = itemsOf(reading);
    const cards = reading.cards.map(card => {
        if (!card.name) return card;
        const own = spiritItems(card, reading);
        items.push(...own);
        return { ...card, spirit: true, score: own.reduce((sum, { points }) => sum + points, 0) };
    });
    return { ...reading, items, cards };
}
