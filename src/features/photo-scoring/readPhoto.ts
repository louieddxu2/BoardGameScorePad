import { getTurnstileToken } from '../../services/turnstile';
import { recordAiGenerationAttempt } from '../ai-generator/services/aiUsageLimit';
import { describeCell, observationKind, type PhotoPlan, type Reading } from './scoreInputs';
import { collectReadings, groupDetails, locateCells, reconcile, sameObservation, type Batch, type Detail, type PhotoResult } from './photoReadings';
import { colorLayers, drawDetail, drawIndex, drawMap, fullPhoto, withRuler } from './photoViews';
import { readKingdoms, usesSquareKingdom } from './territories';
import { auditAreas } from './regions';
import type { GameTemplate } from '../../types';

type Stage = 'locate' | 'read' | 'check' | 'grid';
type Input = ReturnType<typeof describeCell> | { player: number; name: string; color: string };
const MAX_REQUESTS = 12;
interface Task {
    stage: Stage | 'positions';
    game: string;
    language: string;
    inputs: Input[];
}

function jpeg(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob && blob.size <= 4 * 1024 * 1024) resolve(blob);
            else reject(new Error('photo'));
        }, 'image/jpeg', 0.92);
    });
}

export async function requestPhoto(task: Task, images: Blob[], signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const form = new FormData();
    images.forEach((blob, i) => form.append(`image_${i}`, blob, 'photo.jpg'));
    form.append('scorePhoto', JSON.stringify(task));
    const token = await getTurnstileToken('ai_generate').catch(() => { throw new Error('verification'); });
    signal.throwIfAborted();
    form.append('turnstileToken', token);
    const response = await fetch('/api/ai-generator', { method: 'POST', body: form, signal });
    if (response.status === 429) throw new Error('limit');
    if (response.status === 403) throw new Error('verification');
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('service');
    return response.json();
}

function loadPhoto(url: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onerror = () => reject(new Error('photo'));
        image.onload = () => image.naturalWidth && image.naturalHeight ? resolve(image) : reject(new Error('photo'));
        image.src = url;
    });
}

function forCheck(plan: PhotoPlan): Batch {
    const inputs = plan.cells.map(cell => {
        const input = describeCell(cell);
        const inventory = cell.guide?.inventory;
        if (inventory) {
            input.item = inventory.elsewhere;
            input.lookFor = inventory.elsewhere;
        }
        return { ...input, image: 1, view: 'other' as const };
    });
    return { details: [{ region: 0, turns: 0, kind: 'other', cells: plan.cells }], inputs };
}

async function inspectDetail(image: HTMLImageElement, area: typeof fullPhoto, detail: Detail) {
    const close = drawDetail(image, area, detail.turns, detail.region === 0 ? 1600 : 960);
    if (detail.kind === 'track') {
        const back = drawDetail(image, area, (detail.turns + 2) % 4);
        return [await jpeg(withRuler(close)), await jpeg(withRuler(back))];
    }
    if (detail.kind === 'pieces') return [await jpeg(close), await jpeg(colorLayers(close))];
    return [await jpeg(close)];
}

export async function readPhoto(
    url: string, plan: PhotoPlan, template: GameTemplate, language: string, signal: AbortSignal,
    onProgress: (stage: Stage) => void,
): Promise<PhotoResult> {
    const image = await loadPhoto(url);
    signal.throwIfAborted();
    if (!recordAiGenerationAttempt()) throw new Error('limit');
    const ask = (stage: Task['stage'], inputs: Input[], images: Blob[]) => {
        signal.throwIfAborted();
        onProgress(stage === 'positions' ? 'check' : stage);
        return requestPhoto({ stage, game: plan.game, inputs, language }, images, signal);
    };
    const whole = await jpeg(drawDetail(image, fullPhoto, 0, 1600));
    if (usesSquareKingdom(template, plan)) {
        const players = [...new Map(plan.cells.map(cell => {
            const { player, name, color } = describeCell(cell);
            return [player, { player, name, color }] as const;
        })).values()];
        const upright = await ask('grid', players, [whole]);
        const inverted = await ask('grid', players, [await jpeg(drawDetail(image, fullPhoto, 2, 1600))]);
        return { agreed: readKingdoms(plan, upright, inverted), unconfirmed: [] };
    }

    const { map, regions } = drawMap(image);
    const index = regions.length > 1 ? [await jpeg(drawIndex(image, regions.slice(1)))] : [];
    const overview = await jpeg(map);
    const agreed: Reading[] = [], unconfirmed: Reading[] = [];
    // Limit a single scan's cost even on very large boards. Keep a check in reserve for
    // every page we start. Missing detail reads cannot qualify for automatic application.
    let remaining = MAX_REQUESTS;
    for (let start = 0; start < plan.cells.length && remaining >= 3;) {
        const cells = plan.cells.slice(start, start + 64);
        while (cells.length > 1 && JSON.stringify(cells.map(describeCell)).length > 36000) cells.pop();
        start += cells.length;
        const page = { ...plan, cells };
        remaining -= 2;
        const layout = await ask('locate', cells.map(describeCell), [overview, ...index]);
        const details = locateCells(page, layout, regions.length);
        const observations: Reading[] = [];
        for (const batch of groupDetails(details)) {
            if (!remaining) break;
            remaining--;
            signal.throwIfAborted();
            const images: Blob[] = [];
            for (const detail of batch.details) images.push(...await inspectDetail(image, regions[detail.region], detail));
            const reply = await ask('read', batch.inputs, images);
            observations.push(...collectReadings(batch, reply, false, regions));
        }
        // The independent reader sees the table and unlabelled crops, never the proposed
        // player assignments, measures or answers from the first reader.
        const check = forCheck(page);
        const selected = new Set(details.map(detail => detail.region));
        const areas = auditAreas(regions, selected);
        const zoom = areas.length ? [await jpeg(drawIndex(image, areas, true))] : index;
        const views = [whole, ...zoom];
        const audit = await ask('check', check.inputs, views);
        const result = reconcile(page, observations, collectReadings(check, audit, true));

        // Mixing coordinates with card transcription caused missed cards in the blind trial.
        // Only run a separate position check for piles with two matching counts.
        const pieces = new Set(details.filter(d => d.kind === 'pieces').flatMap(d => d.cells)
            .filter(cell => !cell.guide?.inventory && observationKind(cell) === 'number'));
        const cellsToLocate = result.agreed.filter(row => pieces.has(row.cell)).map(row => row.cell);
        let positions: Reading[] = [];
        if (cellsToLocate.length && remaining) {
            remaining--;
            const [batch] = groupDetails([{ region: 0, turns: 0, kind: 'pieces', cells: cellsToLocate }]);
            const reply = await ask('positions', cellsToLocate.map(describeCell), views);
            positions = collectReadings(batch, reply);
        }
        agreed.push(...result.agreed.filter(row => !pieces.has(row.cell) ||
            positions.some(other => sameObservation(row, other))));
        unconfirmed.push(...result.unconfirmed.filter(row => !pieces.has(row.cell)));
    }
    return { agreed, unconfirmed };
}
