import { coloursOf } from './crescendo';
import { KINDS, TOKENS } from './kinds';
import { hull, svgOf, text, WARN, WHITE, WIDTH, type Drawing, type Panel, type Point, type Size } from '../pictureParts';
import type { BoardReading, Card, Colour, Item } from './rules';

/** A card with its points; those of a spirit card come from the board. */
export interface CardReading extends Card { spirit?: boolean }

/** Every score of one player, with the cells it was earned on. Places are shares of the photo. */
export interface ScoreReading extends BoardReading {
    items: Item[];
    cards: CardReading[];
}

const sum = (values: number[] = []) => values.reduce((a, b) => a + b, 0);

/** Points by kind; the points of spirit cards count as `spirit`, wherever they were earned. */
export function pointsByKind({ items, cards }: ScoreReading) {
    const points: Record<string, number[]> = {};
    for (const { kind, points: earned } of items) (points[kind] ??= []).push(earned);
    for (const card of cards) {
        if (card.spirit) points.spirit ??= [];
        else (points.card ??= []).push(card.score ?? 0);
    }
    return points;
}

export const totalOf = (reading: ScoreReading) => sum(Object.values(pointsByKind(reading)).flat());

/** Points of every kind this side of the board has, in the order of the rules. */
export function pointRows(reading: ScoreReading): [string, number][] {
    const points = pointsByKind(reading);
    return ['tree', 'mountain', 'field', 'building', reading.side === 'B' ? 'island' : 'river',
        ...(reading.modules?.sanctuaries ? ['sanctuary'] : []), ...(reading.modules?.whispers ? ['whisper'] : []), 'card', ...(points.spirit ? ['spirit'] : [])]
        .map(kind => [kind, sum(points[kind])]);
}

interface Placed {
    w: number;
    h: number;
    /** Distance between two neighbouring cells. */
    unit: number;
    cells: { f: string; stack?: string; doubt: boolean; hex: Point[]; base: Point; top: Point }[];
    cards: (CardReading & { size: number })[];
    tiles: { stack: string; quad: Point[] }[];
}

/** A part of the photo as wide as the picture. */
interface Frame extends Panel {
    /** From the photo to the picture. */
    at: (p: Point) => Point;
    list: (points: Point[]) => string;
    /** Pixels of the picture for one of the photo. */
    k: number;
}

function frameOf(points: Point[], { w, h }: Placed, margin: number, y = 0): Frame {
    const xs = points.map(p => p[0]);
    const ys = points.map(p => p[1]);
    const x0 = Math.max(0, Math.min(...xs) - margin);
    const y0 = Math.max(0, Math.min(...ys) - margin);
    const x1 = Math.min(w, Math.max(...xs) + margin);
    const y1 = Math.min(h, Math.max(...ys) + margin);
    const k = WIDTH / (x1 - x0);
    const at = (p: Point): Point => [(p[0] - x0) * k, (p[1] - y0) * k + y];
    return {
        y, k, at, height: Math.round((y1 - y0) * k), place: [-x0 * k, y - y0 * k, w * k, h * k],
        list: points => points.map(p => at(p).map(v => v.toFixed(1)).join()).join(' '),
    };
}

/** With cells smaller than this the scores would cover each other: then the board is shown a second time, large, if it gains this much. */
const CROWDED = WIDTH * 0.075;
const WORTH = 1.2;
const GAP = 14;

/** Whether a place lies in an outline whose corners go round. */
const isInside = ([x, y]: Point, outline: Point[]) => {
    const sides = outline.map(([ax, ay], n) => {
        const [bx, by] = outline[(n + 1) % outline.length];
        return (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0;
    });
    return sides.every(side => side === sides[0]);
};

/** Numbers of what the tokens do not show. */
const NUMBERS: Record<string, { fill: string; rim: string }> = {
    whisper: { fill: '#dcc2ff', rim: '#2c1150' },
    spirit: { fill: WHITE, rim: '#a3155f' },
    sanctuary: { fill: WHITE, rim: '#5f3b17' },
    card: { fill: WHITE, rim: '#5a2b99' },
};

/** Every score written where it was earned. */
function render(reading: ScoreReading, placed: Placed): Drawing {
    const { unit, cells, cards, tiles } = placed;
    const seen = cards.filter(card => !card.out);
    const corners = cells.flatMap(cell => cell.hex);
    const middle = [0, 1].map(n => corners.reduce((a, p) => a + p[n], 0) / corners.length);
    const board = corners.map(p => [middle[0] + (p[0] - middle[0]) * 1.42, middle[1] + (p[1] - middle[1]) * 1.3] as Point);
    const margin = unit * 0.5;
    const table = frameOf([...board, ...seen.flatMap(card => [...card.quad, card.mid]), ...tiles.flatMap(({ quad }) => quad)], placed, margin);
    const large = frameOf(board, placed, margin, table.height + GAP);
    const near = unit * table.k < CROWDED && large.k / table.k > WORTH ? large : table;
    const frames = near === table ? [table] : [table, near];
    const H = near.y + near.height;
    const { at } = near;
    const U = unit * near.k;
    const top = (cell: number) => at(cells[cell].top);

    let doubts = 0; // one question for one doubt
    const taken: Point[] = []; // where a number already is
    let edge = near.y;
    /** Small and round, so that it is not taken for a number. */
    const question = (x: number, y: number, size: number) => {
        doubts++;
        const r = size * 0.3;
        return `<circle cx="${x}" cy="${y}" r="${r}" fill="${WARN}" stroke="${WHITE}" stroke-width="${r * 0.2}"/>${text(x, y + r * 0.04, '?', r * 1.5, WHITE)}`;
    };
    /** A bare number: the tokens under it show what it is for. An uncertain one has a mark on its shoulder. */
    const note = (x: number, y: number, value: number | string, kind: string | null, size: number, sure = true) => {
        taken.push([x, y]);
        const written = String(value);
        // Never cut off by the edge of the picture.
        const half = size * ((sure ? 0.2 : 0.5) + 0.3 * written.length);
        x = Math.min(Math.max(x, half), WIDTH - half);
        y = Math.max(y, edge + size * 0.7);
        const { fill, rim } = (kind && NUMBERS[kind]) || { fill: WHITE, rim: '#10151f' };
        return `<g stroke="${rim}" stroke-width="${size * 0.24}" stroke-linejoin="round" paint-order="stroke">${text(x, y, written, size, fill)}</g>${sure ? '' : question(x + size * (0.2 + 0.3 * written.length), y - size * 0.42, size)}`;
    };
    const lines = (pairs: [Point, Point][], color: string, width = 0.03) => {
        const drawn = pairs.map(([a, b]) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>`).join('');
        return `<g stroke="${WHITE}" stroke-width="${U * (width + 0.02)}" stroke-linecap="round">${drawn}</g><g stroke="${color}" stroke-width="${U * width}" stroke-linecap="round">${drawn}</g>`;
    };
    const joined = (group: number[]) => group.flatMap((a, n) => group.slice(n + 1)
        .filter(b => reading.near[a].includes(b)).map(b => [top(a), top(b)] as [Point, Point]));

    const low: string[] = [];
    const high: string[] = [];
    const marked = new Set<number>(); // cells with a number of their own
    const size = Math.max(Math.min(U * 0.34, WIDTH * 0.036), WIDTH * 0.024);
    const islands = reading.items.filter(item => item.kind === 'island').length;

    /** The outer edge of an island. */
    const shore = (group: number[]) => {
        const inside = new Set(group);
        return group.flatMap(i => {
            const hex = cells[i].hex.map(at);
            const c = at(cells[i].base);
            return hex.map((a, n) => [a, hex[(n + 1) % 6]] as [Point, Point]).filter(([a, b]) => {
                const beyond: Point = [a[0] + b[0] - c[0], a[1] + b[1] - c[1]];
                return !reading.near[i].some(j => {
                    const base = at(cells[j].base);
                    return inside.has(j) && Math.hypot(base[0] - beyond[0], base[1] - beyond[1]) < U * 0.4;
                });
            });
        });
    };
    /** On the empty cell with the most room, so that it is not taken for a token's score; without one, beside a token. */
    const roomIn = (group: number[]) => {
        const free = group.filter(i => cells[i].f === '.');
        const used = free.length ? cells.filter(cell => cell.f !== '.').map(cell => at(cell.top)) : [];
        const spots: Point[] = free.length ? free.map(i => at(cells[i].base))
            : group.flatMap(i => [[-0.38, -0.3], [0.38, -0.3], [-0.38, 0.25], [0.38, 0.25]]
                .map(([dx, dy]) => [top(i)[0] + dx * U, top(i)[1] + dy * U] as Point));
        const room = (p: Point) => Math.min(U * 1.5, ...used.concat(taken).map(q => Math.hypot(p[0] - q[0], p[1] - q[1])));
        return spots.reduce((a, b) => room(b) > room(a) + 1 ? b : a);
    };

    /** The outline of every stack, from its foot to its top. */
    const bodies = cells.map(({ hex, base, top: up }) => hull([base, up].flatMap(c => hex.map(p => at([c[0] + (p[0] - base[0]) * 0.9, c[1] + (p[1] - base[1]) * 0.9])))));
    /** Beside the middle of a top, on the side asked for if no nearer stack or number is there. */
    const beside = (i: number, dx: number, dy: number): Point => {
        const [x, y] = top(i);
        const nearer = bodies.filter((_, j) => cells[j].f !== '.' && cells[j].base[1] > cells[i].base[1]);
        const spots = [[dx, dy], [dx, -dy], [-dx, dy], [-dx, -dy], [0, -0.35], [0.3, -0.42], [-0.3, -0.42], [0.45, -0.25], [-0.45, -0.25]].map(([a, b]) => [x + a * U, y + b * U] as Point);
        return spots.find(p => !nearer.some(body => [-0.12, 0.12].some(side => isInside([p[0] + side * U, p[1]], body))) && taken.every(q => Math.hypot(p[0] - q[0], p[1] - q[1]) > U * 0.28)) ?? spots[0];
    };

    /** A sanctuary's points stand on its tile; its place on the board shows the two colours that count around it. */
    const emblem = (x: number, y: number, colours: string) => {
        const r = size * 0.36;
        const half = (colour: string, sweep: number) => `<path d="M${x} ${y - r}A${r} ${r} 0 0 ${sweep} ${x} ${y + r}Z" fill="${TOKENS[colour as Colour]}"/>`;
        return `<g>${half(colours[0], 0)}${half(colours[1], 1)}<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${WHITE}" stroke-width="${r * 0.24}"/></g>`;
    };
    const onTiles = new Map<string, number>();

    // One mark for one score; what was counted together is joined by a thin line. Islands last: they can stand anywhere on their ground.
    for (const { kind, cells: group, points } of [...reading.items].sort((a, b) => Number(a.kind === 'island') - Number(b.kind === 'island'))) {
        if (!points) continue;
        if (kind === 'island') {
            if (islands > 1) low.push(lines(shore(group), KINDS.island.fill, 0.035));
            high.push(note(...roomIn(group), points, kind, size));
        } else if (kind === 'spirit') {
            const left = group.map(top).sort((a, b) => a[0] - b[0])[0];
            low.push(lines(joined(group), KINDS.spirit.fill));
            high.push(note(left[0] - U * 0.3, left[1] - U * 0.2, `+${points}`, kind, size));
        } else if (kind === 'sanctuary' && tiles.some(({ stack }) => stack === cells[group[0]].stack)) {
            const stack = cells[group[0]].stack!;
            onTiles.set(stack, points);
            const [x, y] = beside(group[0], 0.25, 0.22);
            taken.push([x, y]);
            high.push(emblem(x, y, coloursOf(stack)!));
            if (cells[group[0]].doubt) high.push(question(x + size * 0.42, y - size * 0.42, size));
            marked.add(group[0]);
        } else if (kind === 'whisper') {
            high.push(note(...beside(group[0], -0.27, -0.2), points, kind, size));
        } else if (group.length > 1) {
            const pairs = kind === 'river'
                ? group.slice(1).map((cell, n) => [top(group[n]), top(cell)] as [Point, Point]) : joined(group);
            low.push(lines(pairs, KINDS[kind].fill));
            const [a, b] = pairs[pairs.length >> 1];
            high.push(note((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, points, kind, size));
        } else {
            high.push(note(...beside(group[0], 0.25, 0.22), points, kind, size, kind === 'field' || !cells[group[0]].doubt));
            if (kind !== 'field') marked.add(group[0]);
        }
    }
    cells.forEach(({ doubt }, i) => {
        if (doubt && !marked.has(i)) high.push(question(...beside(i, 0.25, 0.22), size));
    });

    edge = 0;
    for (const { stack, quad } of tiles) {
        if (!onTiles.has(stack)) continue;
        const [left, right, , foot] = quad.map(table.at);
        const tall = Math.max(Math.min(Math.hypot(right[0] - left[0], right[1] - left[1]) * 0.3, WIDTH * 0.045), WIDTH * 0.034);
        high.push(note((right[0] + foot[0]) / 2, (right[1] + foot[1]) / 2, onTiles.get(stack)!, 'sanctuary', tall));
    }
    // The score right beside the number it was read from.
    for (const card of cards) {
        if (card.out) {
            if (card.score == null || !card.sure) doubts++;
            continue;
        }
        const [x, y] = table.at(card.mid);
        const tall = Math.max(card.size * table.k * 0.5, WIDTH * 0.034);
        if (card.score == null) high.push(question(x - card.size * table.k * 0.7, y, tall));
        else high.push(note(x - card.size * table.k * 0.7, y, card.score, card.spirit ? 'spirit' : 'card', tall, card.sure));
    }

    // What was not read lies in the dark.
    const shades = frames.map(({ y, height, k, list }, n) => {
        const cell = unit * k;
        // Each part lights only what is written in it.
        const onCards = frames.length > 1 && !n;
        const lit = n ? [] : [...seen.map(card => card.quad), ...tiles.map(({ quad }) => quad)];
        return `<filter id="soft${n}"><feGaussianBlur stdDeviation="${cell * 0.16}"/></filter><mask id="out${n}"><rect y="${y}" width="${WIDTH}" height="${height}" fill="${WHITE}"/><g fill="#000" stroke="#000" stroke-linejoin="round" filter="url(#soft${n})">${onCards ? '' : `<polygon points="${list(hull(board))}" stroke-width="${cell * 0.2}"/>`}${lit.map(quad => `<polygon points="${list(quad)}" stroke-width="${cell * 0.1}"/>`).join('')}</g></mask>`;
    });
    const svg = svgOf(H, `
<defs>${shades.join('')}</defs>
${frames.map(({ y, height }, n) => `<rect y="${y}" width="${WIDTH}" height="${height}" fill="#0b1020" fill-opacity=".62" mask="url(#out${n})"/>`).join('')}${low.concat(high).join('')}`);
    // A stack can be tapped from its foot to its top; the front ones last, as they cover those behind.
    const stacks = cells.map((cell, i) => {
        const up = cell.top.map((v, n) => v - cell.base[n]);
        return { key: `cell${i}`, y: cell.base[1], doubt: cell.doubt, empty: cell.f === '.', outline: hull([...cell.hex, ...cell.hex.map(([x, y]) => [x + up[0], y + up[1]] as Point)]).map(at) };
    }).sort((a, b) => a.y - b.y);
    const spots = [
        ...cards.flatMap((card, n) => card.out ? [] : [{ key: `card${n}`, doubt: card.score == null || !card.sure, outline: hull([...card.quad, card.mid]).map(table.at) }]),
        ...stacks.map(({ y: _, ...spot }) => spot),
    ];
    return { svg, height: H, doubts, spots, panels: frames.map(({ y, height, place }) => ({ y, height, place })) };
}

/** Draws the scores on the photo. `tops`: where the top face of every cell was seen, if known. */
export function drawScores({ width: w, height: h }: Size, hexes: Point[][], tops: Point[] | null, reading: ScoreReading) {
    const px = (p: Point): Point => [p[0] * w, p[1] * h];
    const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const bases = hexes.map(hex => px([0, 1].map(n => hex.reduce((a, p) => a + p[n], 0) / hex.length) as Point));
    const steps = reading.near.flatMap((cells, i) => cells.map(j => far(bases[i], bases[j]))).sort((a, b) => a - b);
    return render(reading, {
        w, h,
        unit: steps[steps.length >> 1],
        cells: reading.cells.map(({ f, stack, doubt, whisperDoubt }, i) => ({
            f, stack, doubt: doubt || !!whisperDoubt, hex: hexes[i].map(px), base: bases[i], top: f === '.' || !tops ? bases[i] : px(tops[i]),
        })),
        tiles: (reading.tiles ?? []).map(({ stack, quad }) => ({ stack, quad: quad.map(px) })),
        cards: reading.cards.map(card => ({
            ...card, quad: card.quad.map(px), mid: px(card.mid), size: far(px(card.mid), px(card.down)),
        })),
    });
}
