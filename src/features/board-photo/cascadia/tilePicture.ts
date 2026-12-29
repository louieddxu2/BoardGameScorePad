import { layOver, PANEL, svgOf, text, WARN, WHITE, WIDTH, type Point } from '../pictureParts';
import type { TileScores } from './fillTiles';
import { ANIMALS, Board, LANDS, type Land, type Tile } from './tiles';

const COLORS: Record<string, { fill: string; label: string }> = {
    b: { fill: '#5b3a29', label: '#c99a80' },
    e: { fill: '#a07a35', label: '#e0bd7d' },
    s: { fill: '#d8336f', label: '#ff87b0' },
    h: { fill: '#2f8fd6', label: '#86c8f7' },
    x: { fill: '#e8701a', label: '#ffa764' },
    m: { fill: '#6d7789', label: '#b4bfd0' },
    f: { fill: '#22672a', label: '#7fc987' },
    p: { fill: '#d9a400', label: '#f6cf4d' },
    w: { fill: '#6f9a1c', label: '#bfe05f' },
    r: { fill: '#1558b0', label: '#7db2f2' },
};

const mean = (points: Point[]): Point => [0, 1].map(n => points.reduce((a, p) => a + p[n], 0) / points.length) as Point;
const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Points of every kind, for the row below the photo; an animal without a chosen card has none. */
export const tilePoints = ({ lands, animals }: TileScores): [string, number | null][] => [
    ...ANIMALS.map(animal => [animal, animals[animal] ? sum(animals[animal]!.map(({ points }) => points)) : null] as [string, number | null]),
    ...LANDS.map(land => [land, lands[land].length] as [string, number]),
];

/** Animals as round marks, the largest area of each land as a line through it with its size in a square. */
export async function drawTiles(photo: HTMLCanvasElement, tiles: Tile[], scores: TileScores, labels: Record<string, string>) {
    const { width: w, height: h } = photo;
    const board = new Board(tiles);
    const corners = tiles.flatMap(({ hex }) => hex.map(([x, y]) => [x * w, y * h] as Point));
    const xs = corners.map(p => p[0]);
    const ys = corners.map(p => p[1]);
    const size = Math.sqrt(sum(tiles.map((_, i) => area(corners.slice(i * 6, i * 6 + 6)))) / tiles.length / 0.866);
    const [x0, y0] = [Math.max(0, Math.min(...xs) - size * 0.4), Math.max(0, Math.min(...ys) - size * 0.4)];
    const [x1, y1] = [Math.min(w, Math.max(...xs) + size * 0.4), Math.min(h, Math.max(...ys) + size * 0.4)];
    const k = WIDTH / (x1 - x0);
    const H = (y1 - y0) * k;
    const U = size * k;
    const at = ([x, y]: Point): Point => [(x * w - x0) * k, (y * h - y0) * k];
    const hexes = tiles.map(({ hex }) => hex.map(at));
    const middle = hexes.map(mean);
    const token = tiles.map(({ mid }) => at(mid));
    /** Middle of a side: side n lies between corner n - 1 and corner n. */
    const edge = (i: number, side: number) => mean([hexes[i][(side + 5) % 6], hexes[i][side]]);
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
        const { fill } = COLORS[kind];
        const shape = LANDS.includes(kind as Land)
            ? `<rect x="${x - R * 0.95}" y="${y - R * 0.95}" width="${R * 1.9}" height="${R * 1.9}" rx="${R * 0.4}"` : `<circle cx="${x}" cy="${y}" r="${R}"`;
        return `${shape} fill="${fill}" stroke="${WHITE}" stroke-width="${R * 0.12}"/>${text(x, y + R * 0.03, value, R * (value > 9 ? 1.15 : 1.4), WHITE)}`;
    };

    for (const animal of ANIMALS) {
        for (const { cells, points } of scores.animals[animal] ?? []) {
            if (!cells.length) continue; // a bonus for several groups together only counts in the sum
            const pairs = cells.flatMap((a, n) => cells.slice(n + 1)
                .filter(b => cells.length === 2 || board.around(a).includes(b)).map(b => [token[a], token[b]]));
            if (pairs.length) low.push(path(pairs, COLORS[animal].fill, 0.06));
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
        if (links.length) low.push(path(links, COLORS[land].fill, 0.05));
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

    const points = tilePoints(scores);
    const left = 440;
    const column = (WIDTH - left - 20) / 5;
    const doubts = uncertain.length;
    const total = sum(points.map(([, value]) => value ?? 0));
    const rows = points.map(([kind, value], i) => {
        const x = left + (i % 5 + 0.5) * column;
        const y = H + 30 + (i >= 5 ? 200 : 0);
        return `<g opacity="${value ? 1 : 0.5}">${text(x, y + 55, value ?? '–', 100, WHITE)}${text(x, y + 140, labels[kind], 54, COLORS[kind].label, 700)}</g>`;
    }).join('');
    const cx = left / 2;
    const check = doubts ? `<circle cx="${cx - 165}" cy="${H + 350}" r="32" fill="${WARN}"/>${text(cx - 165, H + 352, '?', 48, WHITE)}<text x="${cx - 120}" y="${H + 352}" font-size="50" font-weight="700" fill="#ffb457" dominant-baseline="central">${labels.check.replace('{n}', String(doubts))}</text>` : '';
    const height = Math.round(H + PANEL);
    const svg = svgOf(height, `${low.join('')}${high.join('')}<rect y="${H}" width="${WIDTH}" height="${PANEL + 1}" fill="#141a28"/>${text(cx, H + (doubts ? 170 : 215), total, 220, WHITE)}${check}${rows}`);
    return { canvas: await layOver(photo, svg, height, [-x0 * k, -y0 * k, w * k, h * k]), doubts };
}

function area(points: Point[]) {
    return Math.abs(sum(points.map(([x, y], i) => {
        const [nx, ny] = points[(i + 1) % points.length];
        return x * ny - nx * y;
    }))) / 2;
}
