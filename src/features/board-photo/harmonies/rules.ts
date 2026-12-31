import type { Point } from '../pictureParts';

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
}

/** The reader knows no rules. A stack it sees that cannot be, such as one of four, gives way to the likeliest that can, and stays uncertain. */
export function allowedCell(cell: Cell): Cell {
    if (isAllowed(`${cell.f}${cell.h || ''}`)) return cell;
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
function riverOf(cells: Cell[], near: number[][]) {
    let best: number[] = [];
    cells.forEach(({ f }, start) => {
        if (f !== 'B') return;
        const back = new Map<number, number | null>([[start, null]]);
        let last = start;
        for (const i of back.keys()) {
            last = i;
            for (const j of near[i]) if (cells[j].f === 'B' && !back.has(j)) back.set(j, i);
        }
        const way: number[] = [];
        for (let i: number | null = last; i !== null; i = back.get(i)!) way.push(i);
        if (way.length > best.length) best = way;
    });
    return best;
}

function itemsOf({ side, near, cells }: BoardReading): Item[] {
    const all = cells.map((_, i) => i);
    const items = all.flatMap((i): Item[] => {
        const { f, h } = cells[i];
        const around = near[i].map(j => cells[j].f);
        if (f === 'G') return [{ kind: 'tree', cells: [i], points: BY_HEIGHT[Math.min(h, 3)] }];
        if (f === 'S') return [{ kind: 'mountain', cells: [i], points: around.includes('S') ? BY_HEIGHT[Math.min(h, 3)] : 0 }];
        if (f === 'R') return [{ kind: 'building', cells: [i], points: h === 2 && new Set(around.filter(c => c !== '.')).size >= 3 ? 5 : 0 }];
        return [];
    });
    for (const group of groupsOf(all.filter(i => cells[i].f === 'Y'), near)) items.push({ kind: 'field', cells: group, points: group.length > 1 ? 5 : 0 });
    if (side === 'B') {
        return [...items, ...groupsOf(all.filter(i => cells[i].f !== 'B'), near).map(group => ({ kind: 'island', cells: group, points: 5 }))];
    }
    const way = riverOf(cells, near);
    return way.length ? [...items, { kind: 'river', cells: way, points: RIVER[way.length] ?? 15 + 4 * (way.length - 6) }] : items;
}

/** What a spirit card in play adds; a building is a red token on another one. */
function spiritItems({ name, placed }: Card, { cells, near }: BoardReading): Item[] {
    const rule = SPIRITS[name!];
    if (!placed || !rule) return [];
    const own = cells.flatMap(({ f, h }, i) => f === rule.colour && (f !== 'R' || h === 2) ? [i] : []);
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
