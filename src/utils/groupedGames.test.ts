import { describe, expect, it } from 'vitest';
import drafts from '../../scoreboards/zh-TW/grouped-games.json';
import type { GameTemplate, Player } from '../types';
import { migrateTemplate } from './dataMigration';
import { calculatePlayerTotal, getAutoColumnError } from './scoring';
import { getStartModeIds, isScoreboardModes, resolveScoreboardModes } from './scoreboardModes';

const [harmonies, parking, agricola, akropolis] = drafts.map((entry, i) =>
    migrateTemplate({ ...entry, id: String(i), createdAt: 1 }));
const active = (board: GameTemplate, ids = getStartModeIds(board.scoreboardModes)) =>
    resolveScoreboardModes(board, ids).template;

function scores(board: GameTemplate, inputs: Record<string, number[]>[]) {
    const players = inputs.map((values, i) => ({
        id: String(i), name: String(i), color: '#000000', totalScore: 0,
        scores: Object.fromEntries(Object.entries(values).map(([name, parts]) => {
            const col = board.columns.find(c => c.name === name)!;
            return [col.id, { parts, optionId: col.quickActions?.find(q => q.value === parts[0])?.id }];
        })),
    })) as Player[];
    return players.map(player => calculatePlayerTotal(player, board, players));
}

describe('Traditional Chinese grouped scoreboards', () => {
    it.each([harmonies, parking, agricola, akropolis])('resolves all module combinations in $name', board => {
        const config = board.scoreboardModes!;
        expect(isScoreboardModes(config, board.columns)).toBe(true);
        for (let mask = 0; mask < 2 ** config.options.length; mask++) {
            const ids = config.options.filter((_, i) => mask & (1 << i)).map(o => o.id);
            const result = resolveScoreboardModes(board, ids);
            expect(result.directInputs).toEqual([]);
            const cols = result.template.columns;
            expect(new Set(cols.map(c => c.id)).size).toBe(cols.length);
            for (const c of cols.filter(c => c.isAuto)) {
                expect(getAutoColumnError(c, { allColumns: cols, playerScores: {} })).toBeNull();
            }
        }
    });

    it('scores one water side with optional nature spirit points', () => {
        const river = active(harmonies);
        expect(scores(river, [1, 2, 3, 4, 5, 6, 7].map(n => ({ '河流\n(A面)': [n] })))).toEqual([0, 2, 5, 8, 11, 15, 19]);
        expect(scores(active(harmonies, ['h-isles', 'h-spirit']), [{ '島嶼\n(B面)': [4], 自然精靈: [6] }])).toEqual([26]);
    });

    it('counts surrounded trucks or sums advanced objectives, keeping penalties', () => {
        expect(scores(active(parking), [{ '貨車\n(基本)': [2], '禁停區\n配件': [1], '停車場\n空格': [1] }])).toEqual([5]);
        expect(scores(active(parking, ['o-advanced']), [{ '貨車\n(進階)': [3, 4] }])).toEqual([7]);
    });

    it('replaces family scoring and adds uncapped horses only in Farmers of the Moor', () => {
        const base = active(agricola);
        const moor = active(agricola, ['ag-moor']);
        expect(base.columns.some(c => c.name === '馬')).toBe(false);
        expect(moor.columns.filter(c => c.name === '家庭成員')).toHaveLength(1);
        const other = scores(base, [{}])[0];
        expect(scores(base, [{ 家庭成員: [3] }])[0] - other).toBe(9);
        expect(scores(moor, [0, 1, 6].map(n => ({ 家庭成員: [3, 3, 1], 馬: [n] })))
            .map(v => v - other)).toEqual([6, 8, 13]);
    });

    it('doubles houses at ten and only eligible values in other districts', () => {
        expect(scores(active(akropolis), [{ 住宅: [3, 10] }])).toEqual([30]);
        const board = active(akropolis, ['ak0', 'ak1']);
        expect(scores(board, [9, 10].map(n => ({
            '住宅\n星數': [3], '住宅\n總值': [n],
            '市場\n星數': [2], '市場\n總值': [5], '市場\n鄰市場廣場': [2],
            花園: [2, 3], 剩餘石頭: [1],
        })))).toEqual([48, 81]);
    });
});
