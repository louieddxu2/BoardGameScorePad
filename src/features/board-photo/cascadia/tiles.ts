import type { Point } from '../pictureParts';

/** Mountains, forests, prairies, wetlands and rivers. */
export const LANDS = ['m', 'f', 'p', 'w', 'r'] as const;
/** Bears, elk, salmon, hawks and foxes. */
export const ANIMALS = ['b', 'e', 's', 'h', 'x'] as const;
export type Land = typeof LANDS[number];
export type Animal = typeof ANIMALS[number];

/** One tile as the reader saw it. Places are shares of the photo. */
export interface Tile {
    at: Point;
    /** The land on each of the six sides, in the order of `STEPS`. */
    sides: string;
    token: Animal | '';
    /** The land, or the token, is uncertain. */
    doubt: boolean;
    unsure: boolean;
    hex: Point[];
    mid: Point;
    /** What it might be, the likeliest first: sides, and animals as one text. */
    lands?: string[];
    kinds?: string;
    /** Taken away by the player: no tile lies here. */
    gone?: boolean;
}

export const mean = (points: Point[]): Point => [0, 1].map(n => points.reduce((a, p) => a + p[n], 0) / points.length) as Point;
/** Middle of a side: side n lies between corner n - 1 and corner n. */
export const edgeOf = (hex: Point[], side: number) => mean([hex[(side + 5) % 6], hex[side]]);

/** What earned points together. */
export interface Group {
    cells: number[];
    points: number;
}

const STEPS: Point[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

/** The tiles of one player by place. */
export class Board {
    private readonly places: Map<string, number>;

    constructor(readonly tiles: Pick<Tile, 'at' | 'sides' | 'token'>[]) {
        this.places = new Map(tiles.map(({ at }, i) => [at.join(), i]));
    }

    /** The tile a number of steps away in one direction, or -1. */
    beside(from: Point, side: number, steps = 1) {
        const [q, r] = STEPS[side];
        return this.places.get([from[0] + q * steps, from[1] + r * steps].join()) ?? -1;
    }

    /** All six neighbours; -1 where there is no tile. */
    around(i: number) {
        return STEPS.map((_, side) => this.beside(this.tiles[i].at, side));
    }

    static step([q, r]: Point, side: number): Point {
        return [q + STEPS[side][0], r + STEPS[side][1]];
    }

    of(animal: Animal) {
        return this.tiles.flatMap(({ token }, i) => token === animal ? [i] : []);
    }

    /** Splits cells into groups that hang together. */
    groups(cells: number[], joined: (i: number, side: number) => number) {
        const left = new Set(cells);
        const found: number[][] = [];
        for (const first of cells) {
            if (!left.delete(first)) continue;
            const group = [first];
            for (const i of group) {
                for (let side = 0; side < 6; side++) {
                    const j = joined(i, side);
                    if (left.delete(j)) group.push(j);
                }
            }
            found.push(group);
        }
        return found;
    }
}

/** The largest connected area of one land; two tiles are connected where both show it on the side they share. */
export function largestLand(board: Board, land: Land): number[] {
    const { tiles } = board;
    const groups = board.groups(tiles.flatMap(({ sides }, i) => sides.includes(land) ? [i] : []), (i, side) => {
        const j = board.beside(tiles[i].at, side);
        return j >= 0 && tiles[i].sides[side] === land && tiles[j].sides[(side + 3) % 6] === land ? j : -1;
    });
    return groups.reduce((a, b) => b.length > a.length ? b : a, []);
}

/** Places beside the tiles where nothing was read, about where a tile would lie. */
export function freePlaces(tiles: Tile[]): { at: Point; hex: Point[] }[] {
    const taken = new Set(tiles.map(({ at }) => at.join()));
    const found = new Map<string, { at: Point; hexes: Point[][] }>();
    for (const { at, hex, gone } of tiles) {
        if (gone) continue;
        const middle = mean(hex);
        STEPS.forEach((_, side) => {
            const place = Board.step(at, side);
            const key = place.join();
            if (taken.has(key)) return;
            const [x, y] = edgeOf(hex, side);
            if (!found.has(key)) found.set(key, { at: place, hexes: [] });
            found.get(key)!.hexes.push(hex.map(([a, b]) => [a + 2 * (x - middle[0]), b + 2 * (y - middle[1])]));
        });
    }
    return [...found.values()].map(({ at, hexes }) => ({ at, hex: hexes[0].map((_, n) => mean(hexes.map(hex => hex[n]))) }));
}
