import { KINDS } from './kinds';
import { svgOf, text, WARN, WHITE, WIDTH, type Drawing, type Point, type Size } from '../pictureParts';
import type { TileScores } from './fillTiles';
import { ANIMALS, Board, edgeOf, freePlaces, LANDS, mean, type Land, type Tile } from './tiles';

const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Points of every kind; an animal without a chosen card has none. */
export const tilePoints = ({ lands, animals }: TileScores): [string, number | null][] => [
    ...ANIMALS.map(animal => [animal, animals[animal] ? sum(animals[animal]!.map(({ points }) => points)) : null] as [string, number | null]),
    ...LANDS.map(land => [land, lands[land].length] as [string, number]),
];

/** Animals as round marks, the largest area of each land as a line through it with its size in a square. `scores`: of the tiles that lie there. */
export function drawTiles({ width: w, height: h }: Size, known: Tile[], scores: TileScores, wide = false): Drawing {
    const tiles = known.filter(tile => !tile.gone);
    const board = new Board(tiles);
    const room = wide ? 1 : 0.4;
    const corners = (tiles.length ? tiles : known).flatMap(({ hex }) => hex.map(([x, y]) => [x * w, y * h] as Point));
    const xs = corners.map(p => p[0]);
    const ys = corners.map(p => p[1]);
    const size = Math.sqrt(sum(tiles.map((_, i) => area(corners.slice(i * 6, i * 6 + 6)))) / Math.max(1, tiles.length) / 0.866);
    const [x0, y0] = [Math.max(0, Math.min(...xs) - size * room), Math.max(0, Math.min(...ys) - size * room)];
    const [x1, y1] = [Math.min(w, Math.max(...xs) + size * room), Math.min(h, Math.max(...ys) + size * room)];
    const k = WIDTH / (x1 - x0);
    const H = Math.round((y1 - y0) * k);
    const U = size * k;
    const at = ([x, y]: Point): Point => [(x * w - x0) * k, (y * h - y0) * k];
    const hexes = tiles.map(({ hex }) => hex.map(at));
    const middle = hexes.map(mean);
    const token = tiles.map(({ mid }) => at(mid));
    const edge = (i: number, side: number) => edgeOf(hexes[i], side);
    /** Middle of the part of a tile that shows this land. */
    const spot = (i: number, land: Land) => {
        const own = [0, 1, 2, 3, 4, 5].filter(side => tiles[i].sides[side] === land);
        return own.length === 6 ? middle[i] : mean(own.map(side => edge(i, side)));
    };

    const low: string[] = [];
    const high: string[] = [];
    const taken: Point[] = [];
    const R = Math.max(U * 0.2, WIDTH * 0.018);
    const path = (parts: Point[][], color: string, width: number) => {
        const drawn = parts.map(points => `<polyline points="${points.map(p => p.map(v => v.toFixed(1)).join()).join(' ')}"/>`).join('');
        return `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="${WHITE}" stroke-width="${U * (width + 0.035)}">${drawn}</g><g stroke="${color}" stroke-width="${U * width}">${drawn}</g></g>`;
    };
    const mark = ([x, y]: Point, value: number, kind: string) => {
        taken.push([x, y]);
        const { fill, square } = KINDS[kind];
        const shape = square
            ? `<rect x="${x - R * 0.95}" y="${y - R * 0.95}" width="${R * 1.9}" height="${R * 1.9}" rx="${R * 0.4}"` : `<circle cx="${x}" cy="${y}" r="${R}"`;
        return `${shape} fill="${fill}" stroke="${WHITE}" stroke-width="${R * 0.12}"/>${text(x, y + R * 0.03, value, R * (value > 9 ? 1.15 : 1.4), WHITE)}`;
    };

    for (const animal of ANIMALS) {
        for (const { cells, points } of scores.animals[animal] ?? []) {
            if (!cells.length) continue; // a bonus for several groups together only counts in the sum
            const pairs = cells.flatMap((a, n) => cells.slice(n + 1)
                .filter(b => cells.length === 2 || board.around(a).includes(b)).map(b => [token[a], token[b]]));
            if (pairs.length) low.push(path(pairs, KINDS[animal].fill, 0.06));
            const [x, y] = token[cells[0]];
            if (points) high.push(mark(pairs.length ? mean(pairs[pairs.length >> 1]) : [x + U * 0.2, y + U * 0.2], points, animal));
        }
    }
    for (const land of LANDS) {
        const group = scores.lands[land];
        if (!group.length) continue;
        // Every tile joined once to one already reached.
        const reached = new Set(group.slice(0, 1));
        const links: Point[][] = [];
        for (const i of reached) {
            board.around(i).forEach((j, side) => {
                if (!group.includes(j) || reached.has(j) || tiles[i].sides[side] !== land || tiles[j].sides[(side + 3) % 6] !== land) return;
                reached.add(j);
                links.push([spot(i, land), mean([edge(i, side), edge(j, (side + 3) % 6)]), spot(j, land)]);
            });
        }
        if (links.length) low.push(path(links, KINDS[land].fill, 0.05));
        const spots = group.map(i => spot(i, land));
        const centre = mean(spots);
        const others = taken.concat(tiles.flatMap((tile, i) => tile.token ? [token[i]] : []));
        const value = (p: Point) => Math.min(U * 0.45, ...others.map(q => far(p, q))) - far(p, centre) * 0.05;
        high.push(mark(spots.reduce((a, b) => value(b) > value(a) ? b : a), group.length, land));
    }
    const uncertain = tiles.flatMap(({ doubt, unsure }, i) => doubt || unsure ? [i] : []);
    for (const i of uncertain) {
        const [x, y] = [middle[i][0], middle[i][1] - U * 0.36];
        high.push(`<circle cx="${x}" cy="${y}" r="${R * 0.6}" fill="${WARN}" stroke="${WHITE}" stroke-width="${R * 0.1}"/>${text(x, y + R * 0.03, '?', R * 0.9, WHITE)}`);
    }

    const svg = svgOf(H, low.concat(high).join(''));
    const spots = [
        ...freePlaces(known).map(({ at: place, hex }) => ({ key: place.join(), outline: hex.map(at), empty: true })),
        ...known.map(({ at: place, hex, doubt, unsure, gone }) => ({ key: place.join(), outline: hex.map(at), empty: gone, doubt: !gone && (doubt || unsure) })),
    ];
    return { svg, height: H, panels: [{ y: 0, height: H, place: [-x0 * k, -y0 * k, w * k, h * k] }], doubts: uncertain.length, spots };
}

function area(points: Point[]) {
    return Math.abs(sum(points.map(([x, y], i) => {
        const [nx, ny] = points[(i + 1) % points.length];
        return x * ny - nx * y;
    }))) / 2;
}
