import type { PhotoCell, PhotoPlan, Reading } from './scoreInputs';
import { decodeObservation, describeCell, inputKind, observationKind } from './scoreInputs';
import { countCenters } from './observationRules';
import type { Area } from './regions';

type View = 'pieces' | 'track' | 'other';
export interface Detail {
    region: number;
    turns: number;
    kind: View;
    cells: PhotoCell[];
}
export interface Batch {
    details: Detail[];
    inputs: (ReturnType<typeof describeCell> & { image: number; view: View })[];
}

function records(reply: unknown, key: 'regions' | 'readings') {
    const values = (reply as Record<string, unknown> | null)?.[key];
    if (!Array.isArray(values)) throw new Error('invalid');
    return values.filter(row => row && typeof row === 'object') as Record<string, unknown>[];
}

export function locateCells(plan: PhotoPlan, reply: unknown, regionCount: number): Detail[] {
    const assigned = new Map<PhotoCell, Detail | null>();
    const details = new Map<string, Detail>();
    for (const { region, turns, kind, fields, player } of records(reply, 'regions')) {
        if (typeof region !== 'number' || !Number.isInteger(region) || region < 0 || region >= regionCount ||
            typeof turns !== 'number' || !Number.isInteger(turns) || turns < 0 || turns > 3 ||
            (kind !== 'pieces' && kind !== 'track' && kind !== 'other') || !Array.isArray(fields)) continue;
        const key = [region, turns, kind].join('/');
        const detail = details.get(key) ?? { region, turns, kind, cells: [] };
        for (const field of fields) {
            const cell = plan.cells.find(c => c.seat === player && c.field === field);
            if (!cell) continue;
            assigned.set(cell, assigned.has(cell) ? null : detail);
        }
        details.set(key, detail);
    }
    assigned.forEach((detail, cell) => detail?.cells.push(cell));
    return [...details.values()].filter(detail => detail.cells.length);
}

/** Image indices are local to each request. Keep a pair of views together. */
export function groupDetails(details: Detail[]): Batch[] {
    const batches: Batch[] = [];
    let count = 0;
    for (const detail of details) {
        const length = detail.kind === 'other' ? 1 : 2;
        if (count + length > 5 || !count) {
            batches.push({ details: [], inputs: [] });
            count = 0;
        }
        const batch = batches[batches.length - 1];
        batch.details.push(detail);
        batch.inputs.push(...detail.cells.map(cell => ({ ...describeCell(cell), view: detail.kind, image: count + 1 })));
        count += length;
    }
    return batches;
}

/** Equally spaced straight tracks only. Measure the step from two visible printed values. */
export function trackValue(raw: unknown): number[] | null {
    if (!Array.isArray(raw) || raw.length !== 5) return null;
    const [a, first, b, second, marker] = raw;
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a === b ||
        ![first, second, marker].every(x => typeof x === 'string' && /^[A-U]$/.test(x))) return null;
    const dx = second.charCodeAt(0) - first.charCodeAt(0);
    const step = dx / (b - a);
    if (Math.abs(dx) < 4 || Math.abs(step) < 1) return null;
    const offset = (marker.charCodeAt(0) - first.charCodeAt(0)) / dx;
    // Limit extrapolation beyond the printed anchors. Never follow the track around a corner.
    if (offset < -1.5 || offset > 2.5) return null;
    const value = a + offset * (b - a);
    return Math.abs(value - Math.round(value)) <= 0.35 ? [Math.round(value)] : null;
}

/** Undo the crop's clockwise rotation, then put every center in the original
 * photo's coordinate system so a different pile of the same size cannot agree. */
function tableCenters(values: number[], detail: Detail, area?: Area) {
    const centers: [number, number][] = [];
    for (let i = 0; i < values.length; i += 2) {
        let x = values[i], y = values[i + 1];
        for (let turn = 0; turn < detail.turns; turn++) [x, y] = [y, 100 - x];
        centers.push(area ? [area.x * 100 + x * area.w, area.y * 100 + y * area.h] : [x, y]);
    }
    return centers;
}

function samePieces(left: [number, number][], right: [number, number][]) {
    if (left.length !== right.length) return false;
    const unused = new Set(right);
    for (const [x, y] of left) {
        // Allow imprecision of up to three percentage points on the whole-table image.
        let best: [number, number] | undefined;
        let distance = 3;
        for (const candidate of unused) {
            const d = Math.hypot(candidate[0] - x, candidate[1] - y);
            if (d <= distance) {
                best = candidate;
                distance = d;
            }
        }
        if (!best) return false;
        unused.delete(best);
    }
    return true;
}

export function collectReadings(batch: Batch, reply: unknown, checking = false, regions: Area[] = []): Reading[] {
    const rows = records(reply, 'readings');
    const usedCenters = new Map<string, PhotoCell>();
    const duplicates = new Set<PhotoCell>();
    const result = batch.details.flatMap(detail => detail.cells.flatMap(cell => {
        const matches = rows.filter(row => row.player === cell.seat && row.field === cell.field);
        if (matches.length !== 1) return [];
        const { evidence, values } = matches[0];
        if (typeof evidence !== 'string' || !evidence.trim() || evidence.length > 320) return [];
        if (detail.kind === 'track' && inputKind(cell.column) !== 'number') return [];
        const pieces = detail.kind === 'pieces' && observationKind(cell) === 'number';
        let observed = detail.kind === 'track' ? trackValue(values) : pieces ? countCenters(values) : values;
        const stock = cell.guide?.inventory;
        if (stock) {
            if (!Array.isArray(observed) || observed.length !== 1 || !Number.isInteger(observed[0]) ||
                observed[0] < 0 || observed[0] > stock.total) return [];
            if (checking) observed = [stock.total - observed[0]];
        }
        if (!Array.isArray(observed) || decodeObservation(cell, observed) === null) return [];
        const centers = pieces ? tableCenters(values as number[], detail, regions[detail.region]) : undefined;
        for (const [x, y] of centers ?? []) {
            const key = [cell.field, Math.round(x), Math.round(y)].join('/');
            const previous = usedCenters.get(key);
            if (previous && previous.seat !== cell.seat) {
                duplicates.add(previous);
                duplicates.add(cell);
            }
            usedCenters.set(key, cell);
        }
        return [{ cell, evidence: evidence.trim(), values: observed, centers }];
    }));
    return result.filter(row => !duplicates.has(row.cell));
}

export function sameObservation(left: Reading, right: Reading) {
    if (left.cell !== right.cell) return false;
    if (left.centers && right.centers && !samePieces(left.centers, right.centers)) return false;
    const kind = observationKind(left.cell);
    const compare = (values: number[]) => kind === 'list' || kind === 'choices' ? [...values].sort((a, b) => a - b) : values;
    return JSON.stringify(compare(left.values)) === JSON.stringify(compare(right.values));
}

export interface PhotoResult {
    agreed: Reading[];
    unconfirmed: Reading[];
}

/** A disagreement is never a suggestion. One-sided evidence needs explicit review. */
export function reconcile(plan: PhotoPlan, details: Reading[], checks: Reading[]): PhotoResult {
    const agreed: Reading[] = [], unconfirmed: Reading[] = [];
    for (const cell of plan.cells) {
        const detail = details.find(row => row.cell === cell);
        const check = checks.find(row => row.cell === cell);
        if (detail && check) {
            if (sameObservation(detail, check)) agreed.push(detail);
        } else {
            const single = detail ?? check;
            // A pile that cannot be located a second time may belong to the supply.
            if (single && (!single.centers || cell.guide?.inventory)) unconfirmed.push(single);
        }
    }
    return { agreed, unconfirmed };
}
