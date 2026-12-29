type Point = [number, number];

export interface CardReading {
    score: number | null;
    sure: boolean;
    spirit?: boolean;
    /** Only in the other photo. */
    out?: boolean;
    quad: Point[];
    mid: Point;
    down: Point;
}

/** Every score of one player, with the cells it was earned on. Places are shares of the photo. */
export interface ScoreReading {
    side: string;
    /** Neighbours of every cell. */
    near: number[][];
    items: { kind: string; cells: number[]; points: number }[];
    cards: CardReading[];
    cells: { f: string; h: number; doubt: boolean }[];
}

const COLORS: Record<string, { fill: string; label?: string }> = {
    tree: { fill: '#4f9a2f', label: '#8fd06b' },
    mountain: { fill: '#66738a', label: '#a9b6cc' },
    field: { fill: '#f2b01e' },
    building: { fill: '#d63b46', label: '#ff8088' },
    river: { fill: '#1787bd', label: '#5fc0ee' },
    island: { fill: '#1787bd', label: '#5fc0ee' },
    card: { fill: '#7a3fc2', label: '#b98cf0' },
    spirit: { fill: '#e23a94', label: '#ff86c4' },
};
const WHITE = '#fff';
const WARN = '#ff8a00';
const FONT = "'Segoe UI','Noto Sans TC','Microsoft JhengHei',system-ui,sans-serif";
const WIDTH = 1600;
const PANEL = 440;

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

function hull(points: Point[]): Point[] {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list: Point[]) => {
        const out: Point[] = [];
        for (const c of list) {
            while (out.length > 1) {
                const [a, b] = out.slice(-2);
                if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
                out.pop();
            }
            out.push(c);
        }
        return out.slice(0, -1);
    };
    return [...half(sorted), ...half(sorted.reverse())];
}

interface Placed {
    w: number;
    h: number;
    /** Distance between two neighbouring cells. */
    unit: number;
    cells: { f: string; doubt: boolean; hex: Point[]; base: Point; top: Point }[];
    cards: (CardReading & { size: number })[];
}

/** Every score written where it was earned, plus the sum below, as an SVG to lay over the photo. */
function render(reading: ScoreReading, placed: Placed, labels: Record<string, string>, bare: boolean) {
    const { unit, cells, cards, w, h } = placed;
    const seen = cards.filter(card => !card.out);
    const corners = cells.flatMap(cell => cell.hex);
    const middle = [0, 1].map(n => corners.reduce((a, p) => a + p[n], 0) / corners.length);
    const board = corners.map(p => [middle[0] + (p[0] - middle[0]) * 1.42, middle[1] + (p[1] - middle[1]) * 1.3] as Point);
    const all = [...board, ...seen.flatMap(card => [...card.quad, card.mid])];
    const xs = all.map(p => p[0]);
    const ys = all.map(p => p[1]);
    const margin = unit * 0.5;
    const x0 = Math.max(0, Math.min(...xs) - margin);
    const y0 = Math.max(0, Math.min(...ys) - margin);
    const x1 = Math.min(w, Math.max(...xs) + margin);
    const y1 = Math.min(h, Math.max(...ys) + margin);
    const k = WIDTH / (x1 - x0);
    const H = (y1 - y0) * k;
    const U = unit * k;
    const at = (p: Point): Point => [(p[0] - x0) * k, (p[1] - y0) * k];
    const list = (points: Point[]) => points.map(p => at(p).map(v => v.toFixed(1)).join()).join(' ');
    const top = (cell: number) => at(cells[cell].top);

    const text = (x: number, y: number, value: string | number, size: number, fill: string) =>
        `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="800" text-anchor="middle" dominant-baseline="central">${value}</text>`;
    let doubts = 0; // one question for one doubt; the panel counts them
    const question = (x: number, y: number, r: number) => {
        doubts++;
        return `<g><circle cx="${x}" cy="${y}" r="${r}" fill="${WARN}" stroke="${WHITE}" stroke-width="${r * 0.18}"/>${text(x, y + r * 0.04, '?', r * 1.5, WHITE)}</g>`;
    };
    const taken: Point[] = []; // where a badge already is
    const badge = (x: number, y: number, value: number | string, kind: string | null, r: number, sure = true) => {
        taken.push([x, y]);
        // Never cut off by the edge of the picture.
        x = Math.min(Math.max(x, r * 1.2), WIDTH - r * 1.4);
        y = Math.max(y, r * 1.4);
        const written = String(value);
        const size = written.startsWith('+') ? 1.02 : written.length > 1 ? 1.15 : 1.4;
        const fill = kind ? COLORS[kind].fill : '#7d8492';
        const mark = `<g filter="url(#drop)"><circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${WHITE}" stroke-width="${r * 0.1}"/>${text(x, y + r * 0.03, written, r * size, kind === 'field' ? '#3a2600' : WHITE)}</g>`;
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
    const R = Math.max(U * 0.27, WIDTH * 0.021);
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
        const sure = !group.some(i => cells[i].doubt);
        const [x, y] = top(group[0]);
        if (!points) {
            // Earned nothing, but not certain: only the question.
            if (!sure) high.push(question(x + U * 0.22, y + U * 0.2, R * 0.62));
        } else if (kind === 'island') {
            if (islands > 1) low.push(lines(shore(group), COLORS.island.fill, 0.045));
            high.push(badge(...roomIn(group), points, kind, R));
        } else if (kind === 'spirit') {
            const left = group.map(top).sort((a, b) => a[0] - b[0])[0];
            low.push(lines(joined(group), COLORS.spirit.fill));
            high.push(badge(left[0] - U * 0.3, left[1] - U * 0.2, `+${points}`, kind, R));
        } else if (group.length > 1) {
            const pairs = kind === 'river'
                ? group.slice(1).map((cell, n) => [top(group[n]), top(cell)] as [Point, Point]) : joined(group);
            low.push(lines(pairs, COLORS[kind].fill));
            const [a, b] = pairs[pairs.length >> 1];
            high.push(badge((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, points, kind, R, sure));
        } else high.push(badge(x + U * 0.22, y + U * 0.2, points, kind, R, sure));
    }

    // The score right beside the number it was read from.
    for (const card of cards) {
        if (card.out) {
            if (card.score == null || !card.sure) doubts++;
            continue;
        }
        const size = card.size * k;
        const [x, y] = at(card.mid);
        if (card.score == null) high.push(question(x - size * 0.62, y, Math.max(size * 0.25, WIDTH * 0.018)));
        else high.push(badge(x - size * 0.7, y, card.score, card.score ? (card.spirit ? 'spirit' : 'card') : null,
            Math.max(size * 0.4, WIDTH * 0.025), card.sure));
    }

    // Two rows of numbers beside the total: large enough on a phone held upright.
    const points = pointsByKind(reading);
    const order = ['tree', 'mountain', 'field', 'building', reading.side === 'B' ? 'island' : 'river', 'card', ...(points.spirit ? ['spirit'] : [])];
    const left = 480;
    const perRow = Math.ceil(order.length / 2);
    const column = (WIDTH - left - 20) / perRow;
    const chip = (kind: string, i: number) => {
        const x = left + (i % perRow + 0.5) * column;
        const y = H + 30 + (i >= perRow ? 200 : 0);
        const value = sum(points[kind]);
        const { fill, label } = COLORS[kind];
        return `<g opacity="${value ? 1 : 0.5}">${text(x, y + 55, value, 100, WHITE)}<text x="${x}" y="${y + 140}" font-size="54" font-weight="700" fill="${label ?? fill}" text-anchor="middle" dominant-baseline="central">${labels[kind]}</text></g>`;
    };
    const height = Math.round(H + (bare ? 0 : PANEL));
    const cx = left / 2;
    const panel = bare ? '' : `<rect y="${H}" width="${WIDTH}" height="${PANEL + 1}" fill="#141a28"/>${text(cx, H + (doubts ? 170 : 215), totalOf(reading), 230, WHITE)}${doubts
        ? `<circle cx="${cx - 170}" cy="${H + 350}" r="32" fill="${WARN}"/>${text(cx - 170, H + 352, '?', 48, WHITE)}<text x="${cx - 122}" y="${H + 352}" font-size="54" font-weight="700" fill="#ffb457" dominant-baseline="central">${labels.check.replace('{n}', String(doubts))}</text>` : ''}${order.map(chip).join('')}`;
    const clear = `<g stroke-width="${U * 0.2}"><polygon points="${list(hull(board))}"/></g>${seen.map(card => `<polygon points="${list(card.quad)}" stroke-width="${U * 0.1}"/>`).join('')}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="${FONT}">
<defs><filter id="drop" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="${U * 0.025}" stdDeviation="${U * 0.03}" flood-opacity=".55"/></filter><filter id="soft"><feGaussianBlur stdDeviation="${U * 0.16}"/></filter>
<mask id="out"><rect width="${WIDTH}" height="${H}" fill="${WHITE}"/><g fill="#000" stroke="#000" stroke-linejoin="round" filter="url(#soft)">${clear}</g></mask></defs>
<rect width="${WIDTH}" height="${H}" fill="#0b1020" fill-opacity=".62" mask="url(#out)"/>${low.join('')}${high.join('')}${panel}</svg>`;
    return { svg, height, doubts, photo: [-x0 * k, -y0 * k, w * k, h * k] as const };
}

/**
 * Draws the scores on the photo. `tops`: where the top face of every cell was seen, if known.
 * `bare`: only the marks, without the sum.
 */
export async function drawScores(
    photo: HTMLCanvasElement, hexes: Point[][], tops: Point[] | null, reading: ScoreReading,
    labels: Record<string, string>, bare = false,
) {
    const { width: w, height: h } = photo;
    const px = (p: Point): Point => [p[0] * w, p[1] * h];
    const far = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const bases = hexes.map(hex => px([0, 1].map(n => hex.reduce((a, p) => a + p[n], 0) / hex.length) as Point));
    const steps = reading.near.flatMap((cells, i) => cells.map(j => far(bases[i], bases[j]))).sort((a, b) => a - b);
    const { svg, height, doubts, photo: place } = render(reading, {
        w, h,
        unit: steps[steps.length >> 1],
        cells: reading.cells.map(({ f, doubt }, i) => ({
            f, doubt, hex: hexes[i].map(px), base: bases[i], top: f === '.' || !tops ? bases[i] : px(tops[i]),
        })),
        cards: reading.cards.map(card => ({
            ...card, quad: card.quad.map(px), mid: px(card.mid), size: far(px(card.mid), px(card.down)),
        })),
    }, labels, bare);

    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(photo, ...place);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
        const marks = new Image();
        marks.src = url;
        await marks.decode();
        context.drawImage(marks, 0, 0, WIDTH, height);
    } finally {
        URL.revokeObjectURL(url);
    }
    return { canvas, doubts };
}
