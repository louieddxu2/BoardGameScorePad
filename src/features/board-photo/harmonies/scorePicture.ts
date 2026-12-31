import { KINDS } from './kinds';
import { hull, svgOf, text, WARN, WHITE, WIDTH, type Drawing, type Panel, type Point, type Size } from '../pictureParts';
import type { BoardReading, Card, Item } from './rules';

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
    cells: { f: string; doubt: boolean; hex: Point[]; base: Point; top: Point }[];
    cards: (CardReading & { size: number })[];
    /** Sanctuary tiles. */
    tiles: Point[][];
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

/** Every score written where it was earned. */
function render(reading: ScoreReading, placed: Placed): Drawing {
    const { unit, cells, cards, tiles } = placed;
    const seen = cards.filter(card => !card.out);
    const corners = cells.flatMap(cell => cell.hex);
    const middle = [0, 1].map(n => corners.reduce((a, p) => a + p[n], 0) / corners.length);
    const board = corners.map(p => [middle[0] + (p[0] - middle[0]) * 1.42, middle[1] + (p[1] - middle[1]) * 1.3] as Point);
    const margin = unit * 0.5;
    const table = frameOf([...board, ...seen.flatMap(card => [...card.quad, card.mid]), ...tiles.flat()], placed, margin);
    const large = frameOf(board, placed, margin, table.height + GAP);
    const near = unit * table.k < CROWDED && large.k / table.k > WORTH ? large : table;
    const frames = near === table ? [table] : [table, near];
    const H = near.y + near.height;
    const { at } = near;
    const U = unit * near.k;
    const top = (cell: number) => at(cells[cell].top);

    let doubts = 0; // one question for one doubt
    const question = (x: number, y: number, r: number) => {
        doubts++;
        return `<g><circle cx="${x}" cy="${y}" r="${r}" fill="${WARN}" stroke="${WHITE}" stroke-width="${r * 0.18}"/>${text(x, y + r * 0.04, '?', r * 1.5, WHITE)}</g>`;
    };
    const taken: Point[] = []; // where a badge already is
    let edge = near.y;
    const badge = (x: number, y: number, value: number | string, kind: string | null, r: number, sure = true) => {
        taken.push([x, y]);
        // Never cut off by the edge of the picture.
        x = Math.min(Math.max(x, r * 1.2), WIDTH - r * 1.4);
        y = Math.max(y, edge + r * 1.4);
        const written = String(value);
        const size = written.startsWith('+') ? 1.02 : written.length > 1 ? 1.15 : 1.4;
        const fill = kind ? KINDS[kind].fill : '#7d8492';
        const mark = `<g filter="url(#drop)"><circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${WHITE}" stroke-width="${r * 0.1}"/>${text(x, y + r * 0.03, written, r * size, (kind && KINDS[kind].ink) || WHITE)}</g>`;
        return sure ? mark : mark + question(x + r * 0.85, y - r * 0.85, r * 0.5);
    };
    const lines = (pairs: [Point, Point][], color: string, width = 0.05) => {
        const drawn = pairs.map(([a, b]) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/>`).join('');
        return `<g stroke="${WHITE}" stroke-width="${U * (width + 0.035)}" stroke-linecap="round">${drawn}</g><g stroke="${color}" stroke-width="${U * width}" stroke-linecap="round">${drawn}</g>`;
    };
    const joined = (group: number[]) => group.flatMap((a, n) => group.slice(n + 1)
        .filter(b => reading.near[a].includes(b)).map(b => [top(a), top(b)] as [Point, Point]));

    const low: string[] = [];
    const high: string[] = [];
    const marked = new Set<number>(); // cells with a score of their own
    const R = Math.max(Math.min(U * 0.27, WIDTH * 0.031), WIDTH * 0.021);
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

    // One mark for one score; what was counted together is joined by a thin line. Islands last: they can stand anywhere on their ground.
    for (const { kind, cells: group, points } of [...reading.items].sort((a, b) => Number(a.kind === 'island') - Number(b.kind === 'island'))) {
        if (!points) continue;
        const [x, y] = top(group[0]);
        if (kind === 'island') {
            if (islands > 1) low.push(lines(shore(group), KINDS.island.fill, 0.045));
            high.push(badge(...roomIn(group), points, kind, R));
        } else if (kind === 'spirit') {
            const left = group.map(top).sort((a, b) => a[0] - b[0])[0];
            low.push(lines(joined(group), KINDS.spirit.fill));
            high.push(badge(left[0] - U * 0.3, left[1] - U * 0.2, `+${points}`, kind, R));
        } else if (kind === 'whisper') {
            high.push(badge(x - U * 0.24, y - U * 0.2, points, kind, R));
        } else if (group.length > 1) {
            const pairs = kind === 'river'
                ? group.slice(1).map((cell, n) => [top(group[n]), top(cell)] as [Point, Point]) : joined(group);
            low.push(lines(pairs, KINDS[kind].fill));
            const [a, b] = pairs[pairs.length >> 1];
            high.push(badge((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, points, kind, R));
        } else {
            high.push(badge(x + U * 0.22, y + U * 0.2, points, kind, R));
            if (kind !== 'field') marked.add(group[0]);
        }
    }
    // Every uncertain cell has its own question, whether it earned anything or not.
    cells.forEach(({ doubt }, i) => {
        if (!doubt) return;
        const [x, y] = [top(i)[0] + U * 0.22, top(i)[1] + U * 0.2];
        high.push(marked.has(i) ? question(x + R * 0.85, y - R * 0.85, R * 0.5) : question(x, y, R * 0.62));
    });

    // The score right beside the number it was read from.
    edge = 0;
    for (const card of cards) {
        if (card.out) {
            if (card.score == null || !card.sure) doubts++;
            continue;
        }
        const size = card.size * table.k;
        const [x, y] = table.at(card.mid);
        if (card.score == null) high.push(question(x - size * 0.62, y, Math.max(size * 0.25, WIDTH * 0.018)));
        else high.push(badge(x - size * 0.7, y, card.score, card.score ? (card.spirit ? 'spirit' : 'card') : null,
            Math.max(size * 0.4, WIDTH * 0.025), card.sure));
    }

    // What was not read lies in the dark.
    const shades = frames.map(({ y, height, k, list }, n) => {
        const cell = unit * k;
        const lit = frames.length > 1 && n ? [] : [...seen.map(card => card.quad), ...tiles];
        return `<filter id="soft${n}"><feGaussianBlur stdDeviation="${cell * 0.16}"/></filter><mask id="out${n}"><rect y="${y}" width="${WIDTH}" height="${height}" fill="${WHITE}"/><g fill="#000" stroke="#000" stroke-linejoin="round" filter="url(#soft${n})"><polygon points="${list(hull(board))}" stroke-width="${cell * 0.2}"/>${lit.map(quad => `<polygon points="${list(quad)}" stroke-width="${cell * 0.1}"/>`).join('')}</g></mask>`;
    });
    const svg = svgOf(H, `
<defs><filter id="drop" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="${R * 0.09}" stdDeviation="${R * 0.11}" flood-opacity=".55"/></filter>${shades.join('')}</defs>
${frames.map(({ y, height }, n) => `<rect y="${y}" width="${WIDTH}" height="${height}" fill="#0b1020" fill-opacity=".62" mask="url(#out${n})"/>`).join('')}${low.join('')}${high.join('')}`);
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
        cells: reading.cells.map(({ f, doubt, whisperDoubt }, i) => ({
            f, doubt: doubt || !!whisperDoubt, hex: hexes[i].map(px), base: bases[i], top: f === '.' || !tops ? bases[i] : px(tops[i]),
        })),
        tiles: (reading.tiles ?? []).map(quad => quad.map(px)),
        cards: reading.cards.map(card => ({
            ...card, quad: card.quad.map(px), mid: px(card.mid), size: far(px(card.mid), px(card.down)),
        })),
    });
}
