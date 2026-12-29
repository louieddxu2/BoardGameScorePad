type Point = [number, number];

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
}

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
