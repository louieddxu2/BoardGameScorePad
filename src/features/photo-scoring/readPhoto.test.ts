import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameSession, GameTemplate } from '../../types';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import { recordAiGenerationAttempt } from '../ai-generator/services/aiUsageLimit';
import { planPhoto, previewPhoto } from './scoreInputs';
import { readPhoto } from './readPhoto';

vi.mock('../ai-generator/services/aiUsageLimit', () => ({ recordAiGenerationAttempt: vi.fn(() => true) }));
vi.mock('./photoViews', () => {
    const canvas = (tag: string) => ({
        toBlob: (callback: (blob: Blob) => void) => callback(new Blob([tag], { type: 'image/jpeg' })),
    });
    return {
        fullPhoto: 0,
        drawMap: () => ({ map: canvas('map'), regions: [
            { x: 0, y: 0, w: 1, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 },
        ] }),
        drawDetail: () => canvas('image'),
        drawIndex: (_: unknown, areas: unknown[], audit: boolean) => canvas(audit ? 'audit' : 'index'),
        colorLayers: () => canvas('colors'),
        withRuler: () => canvas('ruler'),
    };
});

const board: GameTemplate = {
    id: 'private-template', name: 'Market', createdAt: 1,
    columns: [
        { name: 'Eggs', id: 'private-field', formula: 'a1×c1', constants: { c1: 3 }, inputType: 'keypad', isScoring: true },
        { name: 'Cards', id: 'cards', formula: 'a1+next', inputType: 'keypad', isScoring: true },
    ],
};
const session: GameSession = {
    id: 'private-session', name: 'private-name', note: 'private-notes', templateId: board.id, status: 'active',
    startTime: 1, scoringRule: 'HIGHEST_WINS',
    players: ['private-other', 'Mia'].map((name, index) => ({ id: 'private-' + index, name, color: 'red', scores: {}, totalScore: 0 })),
};
const plan = planPhoto(session, board, 'private-1', () => true);
const stage = vi.fn();
const run = (signal = new AbortController().signal) => readPhoto('blob:private-photo', plan, board, 'en', signal, stage);
const row = (field: number, values: number[]) => ({ player: 2, field, values, evidence: 'visible' });
const regions = [
    { player: 2, fields: [1], region: 1, kind: 'pieces', turns: 1 },
    { player: 2, fields: [2], region: 2, kind: 'other', turns: 0 },
];
const send = vi.fn<typeof fetch>();

describe('photo scoring orchestration', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubGlobal('Image', class {
            naturalWidth = 1200;
            naturalHeight = 1600;
            onload!: () => void;
            set src(_: string) { this.onload(); }
        });
        vi.stubGlobal('fetch', send);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('sends only requested inputs and freshly encoded images, then cross-checks without leaking first answers', async () => {
        send.mockResolvedValueOnce(Response.json({ regions }))
            .mockResolvedValueOnce(Response.json({ readings: [row(1, [20, 10, 70, 25]), row(2, [11, 11, 4])] }))
            .mockResolvedValueOnce(Response.json({ readings: [row(1, [2]), row(2, [11, 4, 11])] }))
            .mockResolvedValueOnce(Response.json({ readings: [row(1, [62, 15, 55, 40])] }));
        const result = await run();
        expect(stage.mock.calls.flat()).toEqual(['locate', 'read', 'check', 'check']);
        expect(recordAiGenerationAttempt).toHaveBeenCalledOnce();
        const tasks = send.mock.calls.map(([url, options], index) => {
            expect(url).toBe('/api/ai-generator');
            const form = options!.body as FormData;
            expect(form.get('turnstileToken')).toBe('test-token-ai_generate');
            const files = [...form.entries()].filter(([key]) => key.startsWith('image_'));
            expect(files).toHaveLength([2, 3, 2, 2][index]);
            expect(files.every(([, f]) => f instanceof File && f.type === 'image/jpeg' && f.name === 'photo.jpg')).toBe(true);
            const json = String(form.get('scorePhoto'));
            expect(json).not.toMatch(/private|visible|11,11|modelName|totalScore|scores/);
            return JSON.parse(json);
        });
        expect(tasks[1].inputs).toMatchObject([{ player: 2, image: 1, view: 'pieces' }, { player: 2, image: 3, view: 'other' }]);
        expect(tasks[2].inputs[0]).toMatchObject({ name: 'Mia', view: 'other' });
        expect(tasks[3].stage).toBe('positions');
        expect(tasks[3].inputs).toHaveLength(1);
        expect(tasks[3].inputs[0].item).toBe('Eggs');
        expect(result.unconfirmed).toEqual([]);
        expect(previewPhoto(plan, plan, session, session, board, result.agreed)?.players.map(p => p.totalScore)).toEqual([0, 32]);
    });

    it('withholds loose objects in another area even if both piles have the same size', async () => {
        for (const detail of [[row(1, [20, 10, 70, 25])], []]) {
            send.mockClear();
            send.mockResolvedValueOnce(Response.json({ regions }))
                .mockResolvedValueOnce(Response.json({ readings: detail }))
                .mockResolvedValueOnce(Response.json({ readings: [row(1, [2])] }));
            if (detail.length) send.mockResolvedValueOnce(Response.json({ readings: [row(1, [62, 15, 22, 42])] }));
            expect(await run()).toEqual({ agreed: [], unconfirmed: [] });
            expect(send).toHaveBeenCalledTimes(detail.length ? 4 : 3);
        }
    });

    it('requires two agreeing independent observations even for explicit zero', async () => {
        send.mockResolvedValueOnce(Response.json({ regions: [] }))
            .mockResolvedValueOnce(Response.json({ readings: [row(1, [0])] }));
        const result = await run();
        expect(result.agreed).toEqual([]);
        expect(result.unconfirmed[0].values).toEqual([0]);
    });

    it('stops without any further upload on cancellation or limit', async () => {
        const controller = new AbortController();
        send.mockImplementationOnce(async () => {
            controller.abort();
            return Response.json({ regions });
        });
        await expect(run(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
        expect(send).toHaveBeenCalledOnce();
        send.mockResolvedValueOnce(new Response(null, { status: 429 }));
        await expect(run()).rejects.toThrow('limit');
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('sends only the player identity to both grid reads', async () => {
        const template = DEFAULT_TEMPLATES.find(t => t.bggId === '204583')!;
        const grid = planPhoto(session, template, 'private-1', () => true);
        send.mockResolvedValueOnce(Response.json({ boards: [] })).mockResolvedValueOnce(Response.json({ boards: [] }));
        const result = await readPhoto('blob:private-photo', grid, template, 'en', new AbortController().signal, stage);
        expect(stage.mock.calls.flat()).toEqual(['grid', 'grid']);
        expect(result.agreed).toEqual([]);
        for (const [, options] of send.mock.calls) {
            const task = JSON.parse(String((options!.body as FormData).get('scorePhoto')));
            expect(task.inputs).toEqual([{ player: 2, name: 'Mia', color: 'red' }]);
        }
    });
});
