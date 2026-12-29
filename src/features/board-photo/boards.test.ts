import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import { DEFAULT_TEMPLATES_EN } from '../../data/templates-en';
import type { GameSession, GameTemplate, Player } from '../../types';
import { calculateScoreSession } from '../../utils/sessionScoring';
import { canReadBoard, fillScores, hasScores } from './boards';
import { totalOf, type ScoreReading } from './scorePicture';

const find = (templates: GameTemplate[]) => templates.find(template => template.bggId === '414317')!;
const zh = find(DEFAULT_TEMPLATES);
const en = find(DEFAULT_TEMPLATES_EN);

const seat = (id: string, more: Partial<Player> = {}): Player =>
    ({ id, name: id, color: '#ff0000', scores: {}, totalScore: 0, ...more });
const session = (...players: Player[]) =>
    ({ id: 's', templateId: zh.id, name: 'Harmonies', startTime: 0, status: 'active', players }) as unknown as GameSession;

const place = { quad: [], mid: [0, 0], down: [0, 0] } as unknown as { quad: []; mid: [number, number]; down: [number, number] };
const item = (kind: string, points: number, size = 1) => ({ kind, points, cells: Array.from({ length: size }, (_, i) => i) });
const card = (score: number | null, more = {}) => ({ score, sure: true, ...place, ...more });
const RIVER = [0, 0, 2, 5, 8, 11, 15, 19, 23];

const reading = (side: string, more: Partial<ScoreReading> = {}): ScoreReading => ({
    side, near: [], cells: [],
    items: [
        item('tree', 7), item('tree', 3), item('tree', 0), item('mountain', 7), item('mountain', 0),
        item('field', 5, 3), item('field', 0), item('building', 5), item('building', 5), item('building', 0),
        ...(side === 'A' ? [item('river', 11, 5)] : [item('island', 5), item('island', 5)]),
    ],
    cards: [card(12), card(9, { out: true }), card(0), card(null)],
    ...more,
});
const value = (result: GameSession, column: string) => result.players[0].scores[column]?.parts;

describe('scores from a photo', () => {
    it.each([['zh', zh], ['en', en]])('fills the %s scoreboard so that the total is the one on the picture', (_, template) => {
        for (const side of ['A', 'B']) {
            const read = reading(side);
            const result = fillScores(session(seat('a'), seat('b')), template, 'a', read);
            expect(result.players[0].totalScore).toBe(totalOf(read));
            expect(result.players[0].bonusScore).toBe(0);
            expect(result.players[1]).toMatchObject({ scores: {}, totalScore: 0 });
        }
    });

    it('puts every kind into its own column', () => {
        const result = fillScores(session(seat('a')), zh, 'a', reading('A'));
        expect(value(result, 'landscape')).toEqual([7, 3]);
        expect(value(result, 'animals')).toEqual([7]);
        expect(value(result, 'c323392c-896a-4112-9186-1fcb8ac83cf9')).toEqual([1]);
        expect(value(result, '7f170c04-1b93-4cd4-8a40-a6f109c5a2aa')).toEqual([2]);
        expect(value(result, '426c647a-0521-4bd0-9744-7c6cb6c84f87')).toEqual([5]);
        expect(value(result, '8bdc9128-38dc-4dc5-b46f-4678e9b107e0')).toBeUndefined();
        expect(value(result, '693fa3df-cbef-4645-a3d2-bc260e97dabf')).toEqual([12, 9]);
    });

    it.each([zh, en])('agrees with the reader about rivers of every length', template => {
        RIVER.forEach((points, length) => {
            const read = reading('A', { items: length ? [item('river', points, length)] : [], cards: [] });
            const player = fillScores(session(seat('a')), template, 'a', read).players[0];
            expect([length, player.totalScore, player.bonusScore]).toEqual([length, points, 0]);
        });
    });

    it('adds the points of spirit cards to the total', () => {
        const read = reading('B', { items: [item('tree', 7), item('spirit', 4)], cards: [card(4, { spirit: true })] });
        const player = fillScores(session(seat('a')), zh, 'a', read).players[0];
        expect(player).toMatchObject({ totalScore: 11, bonusScore: 4 });
    });

    it('replaces earlier scores, the other side of the board included', () => {
        const before = calculateScoreSession(session(seat('a', {
            bonusScore: 6, scores: { '8bdc9128-38dc-4dc5-b46f-4678e9b107e0': { parts: [3] }, landscape: { parts: [1] } },
        })), zh);
        expect(hasScores(before.players[0])).toBe(true);
        const read = reading('A');
        expect(fillScores(before, zh, 'a', read).players[0].totalScore).toBe(totalOf(read));
    });

    it('still reaches the total on a scoreboard whose columns were changed', () => {
        const changed = { ...zh, columns: zh.columns.filter(column => column.id !== 'animals').map(column =>
            column.id === 'landscape' ? { ...column, formula: 'a1' } : column) };
        const read = reading('A');
        expect(fillScores(session(seat('a')), changed, 'a', read).players[0]).toMatchObject({ totalScore: totalOf(read), bonusScore: 17 });
    });

    it('is offered only for boards the reader knows', () => {
        expect([zh, en].map(canReadBoard)).toEqual([true, true]);
        expect(canReadBoard({ ...zh, bggId: '1' })).toBe(false);
        expect(canReadBoard({ ...zh, bggId: undefined })).toBe(false);
    });
});
