import { describe, expect, it } from 'vitest';
import drafts from '../../scoreboards/zh-TW/grouped-games.json';
import type { GameTemplate, Player } from '../types';
import { migrateTemplate } from './dataMigration';
import { calculatePlayerTotal, getAutoColumnError } from './scoring';
import { getStartModeIds, isScoreboardModes, resolveScoreboardModes } from './scoreboardModes';

const [harmonies, parking, kingdomino, wingspan] = drafts.map((entry, i) =>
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
    it.each([harmonies, parking, kingdomino, wingspan])('resolves all module combinations in $name', board => {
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

    it('keeps both Kingdomino bonuses optional and stackable', () => {
        expect(active(kingdomino).columns).toHaveLength(6);
        expect(scores(active(kingdomino, ['k-center', 'k-full']), [{ '中央\n城堡': [10], '完全\n拼滿': [5] }])).toEqual([15]);
    });

    it('scores green ties by round, blue caps, and manual totals separately', () => {
        const input = [7, 7, 2, 0].map(n => ({ '第 1 輪': [n], '第 2 輪': [n], '第 3 輪': [n], '第 4 輪': [n] }));
        expect(scores(active(wingspan), input)).toEqual([2 + 3 + 4 + 5, 14, 6, 0]);
        expect(scores(active(wingspan, ['w-blue']), input)).toEqual([20, 20, 8, 0]);
        expect(scores(active(wingspan, []), [{ 輪末目標: [11] }])).toEqual([11]);
    });

    it('handles every green rank and tie size for up to five players', () => {
        const board = active(wingspan);
        const awards = [[4, 1], [5, 2, 1], [6, 3, 2], [7, 4, 3]];
        for (const [i, points] of awards.entries()) {
            for (let ahead = 0; ahead < 5; ahead++) {
                for (let tied = 1; tied <= 5 - ahead; tied++) {
                    const inputs = Array.from({ length: ahead + tied }, (_, j) => ({
                        ['第 ' + (i + 1) + ' 輪']: [j < ahead ? 2 : 1],
                    }));
                    const share = points.slice(ahead, ahead + tied).reduce((a, b) => a + b, 0) / tied;
                    expect(scores(board, inputs)[ahead]).toBe(Math.floor(share));
                }
            }
        }
    });

    it('shares spent nectar points within each habitat and ignores zeroes', () => {
        expect(scores(active(wingspan, ['w-green', 'w-nectar']), [
            { 森林花蜜: [3], 草原花蜜: [5], 濕地花蜜: [1] },
            { 森林花蜜: [3], 草原花蜜: [2], 濕地花蜜: [0] },
            { 森林花蜜: [1], 草原花蜜: [2], 濕地花蜜: [0] },
        ])).toEqual([13, 4, 1]);
    });
});
