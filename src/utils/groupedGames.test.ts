import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../data/templates';
import drafts from '../../scoreboards/zh-TW/grouped-games.json';
import type { GameTemplate, Player } from '../types';
import { migrateTemplate } from './dataMigration';
import { calculatePlayerTotal, getAutoColumnError } from './scoring';
import { getStartModeIds, isScoreboardModes, resolveScoreboardModes } from './scoreboardModes';

const [harmonies, parking, agricola, akropolis, trail, cats] = drafts.map((entry, i) =>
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
    it.each([harmonies, parking, agricola, akropolis, trail, cats])('resolves all module combinations in $name', board => {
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

    it('switches the entire regional scoring sheet while retaining shared categories', () => {
        const us = active(trail);
        const ar = active(trail, ['ar']);
        const nz = active(trail, ['nz']);
        expect([us, ar, nz].map(b => b.columns.length)).toEqual([11, 12, 13]);
        for (const [b, id] of [[us, 341169], [ar, 364011], [nz, 380607]] as const) {
            const original = DEFAULT_TEMPLATES.find(t => Number(t.bggId) === id)!;
            const labels = (t: GameTemplate) => t.columns.map(c => c.name.replace(/\s/g, ''));
            expect(labels(b)).toEqual(labels(original));
            expect(scores(b, [{ 金錢: [14], 建築物: [2, 4], 目標卡: [5, -2] }])).toEqual([11]);
        }
        expect(scores(us, [{ 城市: [6], 危險板塊: [2], '移動3分\n解鎖': [3] }])).toEqual([11]);
        expect(scores(ar, [{ 船: [3], 城市地圖: [4], 農夫板塊: [3], '移動2分\n解鎖': [2] }])).toEqual([15]);
        expect(scores(nz, [{ 貿易站: [2], 港口: [3], 開拓者軌: [16], '結束玩家\n5分': [5] }])).toEqual([25]);
        expect(nz.columns.some(c => c.name === '牛卡')).toBe(false);
    });

    it('uses the family cards instead of treasures and lessons, with beasts independent', () => {
        expect(scores(active(cats), [{ 稀有寶藏: [2], 個人課題卡: [4], 公共課題卡: [3] }])).toEqual([13]);
        const family = active(cats, ['family', 'beasts']);
        expect(family.columns.map(c => c.name)).not.toContain('稀有寶藏');
        expect(family.columns.some(c => /課題|事件/.test(c.name))).toBe(false);
        expect(scores(family, [{ '家庭卡 1': [3], '家庭卡 2': [4], 野獸友誼: [2], 老鼠: [1], 未滿房間: [1] }])).toEqual([11]);
        expect(scores(active(cats, ['event']), [{ 事件: [-3], 稀有寶藏: [2] }])).toEqual([3]);
    });

    it('deducts the sister’s five colours and lessons exactly once in solo play', () => {
        const solo = active(cats, ['solo']);
        expect(scores(solo, [36, 37, 38].map(n => ({
            個人課題卡: [n], '第 1 色': [1], '第 2 色': [2], '第 3 色': [3],
            '第 4 色': [4], '第 5 色': [5], 妹妹課題: [2],
        })))).toEqual([-1, 0, 1]);
    });
});
