import { Board, type Animal, type Group } from './tiles';

/** Points of one animal. `count`: what the column asks for where it takes a number instead of points. */
export interface CardScore {
    groups: Group[];
    count: number;
}

type Rule = (board: Board) => CardScore;

const sum = (groups: Group[]) => groups.reduce((total, { points }) => total + points, 0);
/** Points for the nth of something, from the points for all of them together. */
const each = (totals: number[]) => (n: number) => (totals[Math.min(n + 1, totals.length - 1)] ?? 0) - (totals[Math.min(n, totals.length - 1)] ?? 0);
const scored = (groups: Group[]): CardScore => ({ groups: groups.filter(group => group.points), count: sum(groups) });
const counted = (cells: number[][], totals: number[]): CardScore => {
    const worth = each(totals);
    return { groups: cells.map((group, n) => ({ cells: group, points: worth(n) })), count: cells.length };
};

const herds = (board: Board, animal: Animal) => {
    const cells = board.of(animal);
    const own = new Set(cells);
    return board.groups(cells, (i, side) => {
        const j = board.beside(board.tiles[i].at, side);
        return own.has(j) ? j : -1;
    });
};
const bySize = (groups: number[][], points: number[]) =>
    scored(groups.map(cells => ({ cells, points: points[Math.min(cells.length, points.length - 1)] ?? 0 })));

/** Divides cells among groups that must not overlap, for the most points. Cells in no group earn nothing. */
export function divide(cells: number[], options: Group[]): Group[] {
    const known = new Map<string, Group[]>();
    const best = (left: number[]): Group[] => {
        if (!left.length) return [];
        const key = left.join();
        const before = known.get(key);
        if (before) return before;
        const [first, ...rest] = left;
        let most = best(rest);
        for (const option of options) {
            if (!option.cells.includes(first) || !option.cells.every(cell => left.includes(cell))) continue;
            const next = [option, ...best(rest.filter(cell => !option.cells.includes(cell)))];
            if (sum(next) > sum(most)) most = next;
        }
        known.set(key, most);
        return most;
    };
    return best(cells);
}

/** Elk stand in exact shapes; each elk scores once. */
const shapes = (points: number[], find: (board: Board, own: Set<number>) => number[][]): Rule => board => scored(
    herds(board, 'e').flatMap(herd => divide(herd, [
        ...herd.map(cell => ({ cells: [cell], points: points[1] })),
        ...find(board, new Set(herd)).map(cells => ({ cells, points: points[cells.length] })),
    ])));

const lines = (board: Board, own: Set<number>) => [...own].flatMap(i => [0, 1, 2].flatMap(side => {
    const line = [i];
    const found: number[][] = [];
    while (line.length < 4) {
        const next = board.beside(board.tiles[i].at, side, line.length);
        if (!own.has(next)) break;
        line.push(next);
        found.push([...line]);
    }
    return found;
}));

/** Two side by side, three in a triangle, four in a diamond. */
const clusters = (board: Board, own: Set<number>) => [...own].flatMap(i => {
    const near = board.around(i);
    return near.flatMap((a, side) => {
        const [b, c] = [near[(side + 1) % 6], near[(side + 2) % 6]];
        if (!own.has(a)) return [];
        return [[i, a], ...(own.has(b) ? [[i, a, b], ...(own.has(c) ? [[i, a, b, c]] : [])] : [])];
    });
});

/** Side by side on a circle around any place. */
const rings = (board: Board, own: Set<number>) => [...own].flatMap(i => [0, 1, 2, 3, 4, 5].flatMap(out => {
    const middle = Board.step(board.tiles[i].at, out);
    const ring = [0, 1, 2, 3, 4].map(n => board.beside(middle, (out + 4 + n) % 6));
    const found: number[][] = [];
    const arc = [i];
    for (const next of ring) {
        if (!own.has(next)) break;
        arc.push(next);
        found.push([...arc]);
    }
    return found;
}));

/** Rows of salmon in which none touches more than two others. */
const runs = (board: Board) => herds(board, 's').filter(run =>
    run.every(i => board.around(i).filter(j => run.includes(j)).length <= 2));

const alone = (board: Board, animal: Animal) => board.of(animal)
    .filter(i => !board.around(i).some(j => board.tiles[j]?.token === animal));

/** Hawks that see each other in a straight line, with no other hawk but at least one place in between. */
function sights(board: Board) {
    const hawks = board.of('h');
    const places = board.tiles.flatMap(({ at }) => at);
    const reach = Math.max(...places) - Math.min(...places);
    return hawks.flatMap(i => [0, 1, 2].flatMap(side => {
        const between: number[] = [];
        for (let steps = 1; steps <= reach; steps++) {
            const j = board.beside(board.tiles[i].at, side, steps);
            if (board.tiles[j]?.token === 'h') return steps > 1 ? [{ cells: [i, j], between }] : [];
            if (j >= 0) between.push(j);
        }
        return [];
    }));
}

const kinds = (board: Board, cells: number[], without?: Animal) => {
    const found = new Map<Animal, number>();
    for (const i of cells) {
        const token = board.tiles[i]?.token;
        if (token && token !== without) found.set(token, (found.get(token) ?? 0) + 1);
    }
    return found;
};
const pairs = (board: Board, cells: number[]) => [...kinds(board, cells, 'x').values()].filter(n => n > 1).length;
const foxes = (points: (board: Board, near: number[]) => number): Rule => board =>
    scored(board.of('x').map(i => ({ cells: [i], points: points(board, board.around(i)) })));

const RULES: Record<string, Rule> = {
    bA: board => counted(herds(board, 'b').filter(group => group.length === 2), [0, 4, 11, 19, 27]),
    bB: board => {
        const groups = herds(board, 'b').filter(group => group.length === 3).map(cells => ({ cells, points: 10 }));
        return { groups, count: groups.length };
    },
    bC: board => {
        const result = bySize(herds(board, 'b').filter(group => group.length <= 3), [0, 2, 5, 8]);
        const sizes = new Set(result.groups.map(({ cells }) => cells.length));
        return sizes.size === 3 ? scored([...result.groups, { cells: [], points: 3 }]) : result;
    },
    bD: board => bySize(herds(board, 'b').filter(group => group.length <= 4), [0, 0, 5, 8, 13]),
    eA: shapes([0, 2, 5, 9, 13], lines),
    eB: shapes([0, 2, 5, 9, 13], clusters),
    eC: board => bySize(herds(board, 'e'), [0, 2, 4, 7, 10, 14, 18, 23, 28]),
    eD: shapes([0, 2, 5, 8, 12, 16, 21], rings),
    sA: board => bySize(runs(board), [0, 2, 5, 8, 12, 16, 20, 25]),
    sB: board => bySize(runs(board), [0, 2, 4, 9, 11, 17]),
    sC: board => bySize(runs(board), [0, 0, 0, 10, 12, 15]),
    // The card asks for runs of at least three.
    sD: board => scored(runs(board).filter(run => run.length > 2).map(cells => ({
        cells,
        points: cells.length + new Set(cells.flatMap(i => board.around(i)).filter(j => board.tiles[j]?.token && !cells.includes(j))).size,
    }))),
    hA: board => counted(alone(board, 'h').map(i => [i]), [0, 2, 5, 8, 11, 14, 18, 22, 26]),
    hB: board => {
        const seeing = new Set(sights(board).flatMap(({ cells }) => cells));
        return counted(alone(board, 'h').filter(i => seeing.has(i)).map(i => [i]), [0, 0, 5, 9, 12, 16, 20, 24, 28]);
    },
    hC: board => {
        const groups = sights(board).map(({ cells }) => ({ cells, points: 3 }));
        return { groups, count: groups.length };
    },
    hD: board => scored(divide(board.of('h'), sights(board).map(({ cells, between }) =>
        ({ cells, points: [0, 4, 7, 9][Math.min(3, kinds(board, between, 'h').size)] })))),
    xA: foxes((board, near) => kinds(board, near).size),
    xB: foxes((board, near) => [0, 3, 5, 7][Math.min(3, pairs(board, near))]),
    xC: foxes((board, near) => Math.max(0, ...kinds(board, near, 'x').values())),
    xD: board => scored(divide(board.of('x'), board.of('x').flatMap(i => board.around(i)
        .filter(j => j > i && board.tiles[j].token === 'x')
        .map(j => ({
            cells: [i, j],
            points: [0, 5, 7, 9, 11][pairs(board, [...new Set([...board.around(i), ...board.around(j)])].filter(k => k !== i && k !== j))],
        }))))),
};

/** `card`: the animal and the letter of its scoring card, such as `bA`. */
export const scoreCard = (board: Board, card: string): CardScore => RULES[card](board);
