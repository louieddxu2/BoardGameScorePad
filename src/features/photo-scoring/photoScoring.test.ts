import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import type { GameSession, GameTemplate, ScoreColumn } from '../../types';
import { createPlayerSessionCapabilities } from '../multiplayer/sessionCapabilities';
import { decodeInput, describeCell, existingInput, planPhoto, previewPhoto, type Reading } from './scoreInputs';
import { collectReadings, groupDetails, locateCells, reconcile, trackValue } from './photoReadings';
import { countCenters } from './observationRules';
import { groupTerritories, readKingdoms, usesSquareKingdom } from './territories';
import { auditAreas, findPhotoRegions } from './regions';

const column = (name: string, formula = 'a1', options: Partial<ScoreColumn> = {}): ScoreColumn =>
    ({ id: name, name, formula, inputType: 'keypad', isScoring: true, ...options });
const game = (columns: ScoreColumn[], name = 'Harbor'): GameTemplate => ({ id: 'board', createdAt: 1, name, columns });
const session: GameSession = {
    id: 'game', templateId: 'board', name: 'Harbor', startTime: 1, status: 'active', scoringRule: 'HIGHEST_WINS',
    players: ['Mia', 'Noah'].map((name, i) => ({
        id: name, name, color: i ? 'red' : 'rgb(var(--c-p-blue))', scores: {}, totalScore: 0,
    })),
};
const all = () => true;
const grade = column('Port grade', 'a1', {
    inputType: 'clicker',
    quickActions: ['A', 'B', 'C'].map((id, i) => ({ id, label: id, value: 6 - 3 * i })),
});
const harbor = game([column('Gold crates', 'a1×c1', { constants: { c1: 2 } }), column('Contract cards', 'a1+next'), grade]);

describe('photo observations from blind visual trials', () => {
    it('replays both players, keeping two different cards with the same value and applying local rates', () => {
        const plan = planPhoto(session, harbor, null, all);
        const regions = [0, 2, 12, 0, 3, 18].map((region, i) => ({
            region, player: i < 3 ? 1 : 2, fields: [i % 3 + 1], turns: 0, kind: 'other',
        }));
        const batches = groupDetails(locateCells(plan, { regions }, 21));
        expect(batches).toHaveLength(1);
        expect(batches[0].inputs.map(row => row.image)).toEqual([1, 1, 2, 3, 4, 5]);
        const readings = [[4], [8, 1, 6], [2], [7], [4, 4, 9], [1]].map((values, i) => ({
            player: i < 3 ? 1 : 2, field: i % 3 + 1, values, evidence: 'visible',
        }));
        const details = collectReadings(batches[0], { readings });
        const check = collectReadings(batches[0], { readings: [...readings].reverse() }, true);
        const result = reconcile(plan, details, check);
        expect(result.agreed).toHaveLength(6);
        const next = previewPhoto(plan, plan, session, session, harbor, result.agreed)!;
        expect(next.players.map(p => p.totalScore)).toEqual([26, 37]);
        expect(next.players[1].scores['Contract cards'].parts).toEqual([4, 4, 9]);
        expect(next.players[0].scores['Port grade']).toEqual({ parts: [3], optionId: 'B' });
        expect(next.winnerIds).toEqual(['Noah']);
        expect(session.players[0].scores).toEqual({});
    });

    it('scores the two independent tile transcriptions with the real built-in board', () => {
        const board = DEFAULT_TEMPLATES.find(b => b.bggId === '204583')!;
        const plan = planPhoto(session, board, 'Mia', all);
        expect(usesSquareKingdom(board, plan)).toBe(true);
        const forward = ['W0 W1 F0 F0 F1', 'L1 G0 G1 W1 F0', 'L0 G0 C0 W0 M2', 'G0 G0 B1 B0 M0', 'W0 F1 L0 L1 M0'];
        const reverse = ['M0 L1 L0 F1 W0', 'M0 B0 B1 G0 G0', 'M2 W0 C0 G0 L0', 'F0 W1 G1 G0 L1', 'F1 F0 F0 W1 W0'];
        const packet = (rows: string[]) => ({ boards: [{ player: 1, rows }] });
        const result = readKingdoms(plan, packet(forward), packet(reverse));
        expect(result).toHaveLength(8);
        const next = previewPhoto(plan, plan, session, session, board, result)!;
        expect(next.players[0].scores[board.columns[0].id].parts).toEqual([2, 2, 0]);
        expect(next.players[0].totalScore).toBe(4 + 5 + 2 + 4 + 5 + 6 + 10 + 5);
        expect(next.players[1].scores).toEqual({});
        expect(readKingdoms(plan, packet(forward), packet([...reverse.slice(0, 4), 'F1 F0 F0 W2 W0']))).toEqual([]);
        expect(readKingdoms(plan, packet(forward), packet([]))).toEqual([]);
        const broken = forward.map(row => row.replace('C0', 'F0'));
        expect(readKingdoms(plan, packet(broken), packet(reverse))).toEqual([]);
        expect(usesSquareKingdom(board, planPhoto(session, harbor, 'Mia', all))).toBe(false);
        const twoPlayers = planPhoto(session, board, null, all);
        const duplicates = (rows: string[]) => ({ boards: [1, 2].map(player => ({ player, rows })) });
        expect(readKingdoms(twoPlayers, duplicates(forward), duplicates(reverse))).toEqual([]);
        const impossible = ['W0 C0 F0 F0 F1', ...forward.slice(1).map(row => row.replace('C0', 'G0'))];
        const inverted = [...impossible].reverse().map(row => row.split(' ').reverse().join(' '));
        expect(readKingdoms(plan, packet(impossible), packet(inverted))).toEqual([]);
    });

    it('checks card values individually before writing a single points cell', () => {
        const board = game([column('Llama cards', 'a1', { unit: 'VP' })], 'Llamaland');
        const plan = planPhoto(session, board, 'Mia', all);
        const [batch] = groupDetails([{ region: 4, turns: 0, kind: 'other', cells: plan.cells }]);
        expect(batch.inputs[0].kind).toBe('list');
        const read = (values: number[]) => collectReadings(batch, {
            readings: [{ player: 1, field: 1, evidence: 'card corners', values }],
        });
        const detail = read([7, 8, 10, 11, 10, 10, 12, 11]);
        const check = read([10, 8, 11, 12, 7, 10, 10, 11]);
        const result = reconcile(plan, detail, check);
        expect(previewPhoto(plan, plan, session, session, board, result.agreed)?.players[0].scores['Llama cards'].parts).toEqual([79]);
        expect(reconcile(plan, detail, read([10, 8, 11, 7, 10, 11])).agreed).toEqual([]);
        expect(reconcile(plan, detail, read([79])).agreed).toEqual([]);
        expect(read([])).toEqual([]);
    });

    it('keeps disconnected and diagonal territories separate, including at row boundaries', () => {
        const tiles = [...'ABBA'].map(terrain => ({ terrain, marks: 1 }));
        expect(groupTerritories(tiles, 2)).toHaveLength(4);
    });

    it('rejects five butterfly fragments, keeps the third sideways wolf, and checks against remaining stock', () => {
        const board = game([column('回園狼', 'f1(a1)', { f1: [{ min: 3, score: 27 }] }), column('回園蝴蝶')], 'Night at the Zoo');
        const plan = planPhoto(session, board, 'Mia', all);
        const [batch] = groupDetails([{ region: 13, turns: 0, kind: 'pieces', cells: plan.cells }]);
        const wolf = { player: 1, field: 1, evidence: 'sideways', values: [34.4, 48.6, 48.7, 49.9, 71, 43.2] };
        const butterfly = { player: 1, field: 2, evidence: 'wings', values: [60, 23, 72, 35, 52, 66, 59, 66, 69, 64] };
        const details = collectReadings(batch, { readings: [wolf, butterfly] });
        expect(details.map(row => row.values)).toEqual([[3]]);
        const [audit] = groupDetails([{ region: 0, turns: 0, kind: 'other', cells: plan.cells }]);
        const check = collectReadings(audit, { readings: [{ ...wolf, values: [0] }, { ...butterfly, values: [1] }] }, true);
        const result = reconcile(plan, details, check);
        expect(result.agreed).toEqual(details);
        expect(result.unconfirmed[0].values).toEqual([2]);
        expect(previewPhoto(plan, plan, session, session, board, result.agreed)?.players[0].totalScore).toBe(27);
        expect(reconcile(plan, details, [{ ...details[0], values: [1] }])).toEqual({ agreed: [], unconfirmed: [] });
        expect(countCenters([])).toEqual([0]);
        for (const invalid of [null, [2], [2, 4, 2, 4], [80, 101], [1, null]]) expect(countCenters(invalid)).toBeNull();
    });

    it('uses anchor spacing and rejects malformed tracks', () => {
        expect(trackValue([5, 'C', 10, 'H', 'O'])).toEqual([17]);
        expect(trackValue([10, 'H', 5, 'C', 'O'])).toEqual([17]);
        // Halfway between 17 and 18 is too ambiguous to round into a score.
        expect(trackValue([5, 'C', 10, 'I', 'R'])).toBeNull();
        for (const raw of [[17], [10, 'A', 10, 'B', 'D'], [0, 'A', 5, 'B', 'C'], [5, 'A', 10, 'I', 'Z']]) {
            expect(trackValue(raw)).toBeNull();
        }
    });
});

describe('scope and trust boundaries', () => {
    it('selects active mode inputs, restricting shared and other players without sending unrelated state', () => {
        const board = game([column('x'), column('hidden', 'a1', { displayMode: 'hidden' }),
            column('auto', 'x1', { isAuto: true }), column('derived', 'x1', { inputType: 'auto' }),
            column('team', 'a1', { isShared: true })]);
        board.scoreboardModes = {
            options: [{ id: 'pack', name: 'Pack' }], columns: [{ requiredModeIds: ['pack'], column: column('extra') }],
        };
        const current = { ...session, enabledModeIds: ['pack'], note: 'private' };
        const plan = planPhoto(current, board, null, all);
        expect(plan.cells.map(row => row.column.name)).toEqual(['x', 'team', 'extra', 'x', 'extra']);
        const descriptions = JSON.stringify(plan.cells.map(describeCell));
        expect(descriptions).toContain('"color":"blue"');
        expect(descriptions).not.toMatch(/private|templateId|totalScore|scores/);
        expect(planPhoto(session, board, 'Mia', all).cells.map(row => row.column.name)).toEqual(['x']);
        const caps = createPlayerSessionCapabilities('Noah');
        expect(planPhoto(session, board, null, caps.canEditScore).cells.map(cell => cell.seat)).toEqual([2]);
        const rows = plan.cells.map(cell => ({ cell, evidence: 'ok', values: [2] }));
        const updated = previewPhoto(plan, plan, current, current, board, rows)!;
        expect(updated.players.map(p => p.scores.team.parts)).toEqual([[2], [2]]);
        expect(updated.players[0].scores.team).not.toBe(updated.players[1].scores.team);
        expect(previewPhoto(plan, planPhoto(session, board, null, all), current, session, board, rows)).toBeNull();
    });

    it('fails closed on changed scores, permissions or identity but preserves independent changes', () => {
        const plan = planPhoto(session, harbor, 'Mia', all);
        const edit: Reading = { cell: plan.cells[0], evidence: 'ok', values: [2] };
        const other = { ...session.players[1], scores: { other: { parts: [99] } } };
        const current = { ...session, players: [session.players[0], other] };
        expect(previewPhoto(plan, plan, session, current, harbor, [edit])!.players[1].scores).toEqual(other.scores);
        const changed = { ...session, players: [{ ...session.players[0], scores: { 'Gold crates': { parts: [0] } } }, other] };
        expect(existingInput(edit.cell, changed)).toBe(true);
        expect(previewPhoto(plan, plan, session, changed, harbor, [edit])).toBeNull();
        expect(previewPhoto(plan, planPhoto(session, harbor, 'Mia', () => false), session, current, harbor, [edit])).toBeNull();
        expect(previewPhoto(plan, planPhoto({ ...session, id: 'next' }, harbor, 'Mia', all), session, current, harbor, [edit])).toBeNull();
    });

    it('normalizes only permitted raw input shapes, including negative inputs, weighted parts and choices', () => {
        expect(decodeInput(column('x'), [0])).toBe(0);
        expect(decodeInput(column('x'), [-2])).toBe(-2);
        expect(decodeInput(column('x', 'a1×a2'), [2, 4])).toEqual({ factors: [2, 4] });
        expect(decodeInput(column('x', '(a1×a2)+next'), [2, 3, 5, 1])).toEqual({ history: ['6', '5'] });
        expect(decodeInput(column('x', 'a1×c1+next', { constants: { c1: 3 } }), [2, -1])).toEqual({ history: ['6', '-3'] });
        const multi = { ...grade, isMultiSelect: true };
        expect(decodeInput(multi, [])).toEqual({ multiOptionIds: [] });
        expect(decodeInput(multi, [2, 1])).toEqual({ multiOptionIds: ['B', 'A'] });
        for (const bad of [[-1], [1.5], [4], [0], [1, 1]]) expect(decodeInput(multi, bad)).toBeNull();
        for (const bad of [[], ['0'], [1, 2], [Infinity], [null], null, {}, [true]]) expect(decodeInput(column('x'), bad)).toBeNull();
        expect(decodeInput(column('x', '(a1×a2)+next'), [1])).toBeNull();
    });

    it('drops duplicate assignments, bad references, empty evidence and unrequested rows', () => {
        const plan = planPhoto(session, harbor, 'Mia', all);
        const match = { player: 1, fields: [1], kind: 'other', region: 0, turns: 0 };
        expect(locateCells(plan, { regions: [match, match, { ...match, fields: [2], region: 88 }, { ...match, player: 2 }] }, 2)).toEqual([]);
        const batch = groupDetails(locateCells(plan, { regions: [match] }, 2))[0];
        const row = { player: 1, field: 1, values: [2], evidence: 'clear' };
        for (const readings of [[row, row], [{ ...row, player: 2 }], [{ ...row, evidence: '' }], [{ ...row, values: null }]]) {
            expect(collectReadings(batch, { readings })).toEqual([]);
        }
        expect(() => collectReadings(batch, null)).toThrow('invalid');
    });

    it('does not allow two players to claim the same physical token in one crop', () => {
        const plan = planPhoto(session, game([column('Apples')]), null, all);
        const [batch] = groupDetails([{ region: 2, kind: 'pieces', turns: 0, cells: plan.cells }]);
        const readings = [1, 2].map(player => ({ player, field: 1, values: [7, 20], evidence: 'one apple' }));
        expect(collectReadings(batch, { readings })).toEqual([]);
        readings[1].values = [14, 25];
        expect(collectReadings(batch, { readings })).toHaveLength(2);
    });

    it('preserves nearby tokens as alternative context for the independent check', () => {
        const full = { x: 0, y: 0, w: 1, h: 1 };
        const board = { x: 0.6, y: 0.6, w: 0.2, h: 0.25 };
        const tokens = { x: 0.5, y: 0.62, w: 0.08, h: 0.12 };
        const supply = { ...tokens, y: 0.2 };
        expect(auditAreas([full, board, supply, tokens], new Set([1]))).toEqual([board, tokens]);
        expect(auditAreas([full, board], new Set([0]))).toEqual([]);
    });

    it('separates nearby views into batches and rejects flat empty images', () => {
        const batches = groupDetails([1, 2, 3].map(region => ({ region, kind: 'pieces', turns: 0, cells: [] })));
        expect(batches.map(batch => batch.details.length)).toEqual([2, 1]);
        expect(findPhotoRegions({ width: 50, height: 50, data: new Uint8ClampedArray(10000) } as ImageData)).toEqual([]);
    });
});
