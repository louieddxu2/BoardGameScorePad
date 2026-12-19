import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../data/templates';
import { DEFAULT_TEMPLATES_EN } from '../data/templates-en';
import cascadiaBoard from '../../scoreboards/zh-TW/cascadia.json';
import harmoniesBoard from '../../scoreboards/zh-TW/harmonies.json';
import overparkedBoard from '../../scoreboards/zh-TW/overparked.json';
import agricolaBoard from '../../scoreboards/zh-TW/agricola.json';
import akropolisBoard from '../../scoreboards/zh-TW/akropolis.json';
import greatWesternTrailTrilogyBoard from '../../scoreboards/zh-TW/great-western-trail-trilogy.json';
import isleOfCatsBoard from '../../scoreboards/zh-TW/isle-of-cats.json';
import lostRuinsOfArnakBoard from '../../scoreboards/zh-TW/lost-ruins-of-arnak.json';
import trickerionBoard from '../../scoreboards/zh-TW/trickerion.json';
import type { GameTemplate, Player } from '../types';
import { migrateTemplate } from './dataMigration';
import { calculatePlayerTotal, getAutoColumnError } from './scoring';
import { getStartModeIds, isScoreboardModes, resolveScoreboardModes } from './scoreboardModes';

const [cascadia, harmonies, parking, agricola, akropolis, trail, cats, arnak, trickerion] = [
    cascadiaBoard, harmoniesBoard, overparkedBoard, agricolaBoard, akropolisBoard, greatWesternTrailTrilogyBoard,
    isleOfCatsBoard, lostRuinsOfArnakBoard, trickerionBoard,
].map((entry, i) => migrateTemplate({ ...entry, id: String(i), createdAt: 1 } as GameTemplate));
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
    it.each([harmonies, parking, agricola, akropolis, trail, cats, arnak, trickerion])('resolves all module combinations in $name', board => {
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

    it('also deducts three points per beast cat icon from the sister in solo play with beasts', () => {
        const board = active(cats, ['solo', 'beasts']);
        expect(board.columns.filter(c => c.name === '扣除妹妹得分')).toHaveLength(1);
        expect(scores(board, [{ 個人課題卡: [50], '第 1 色': [4], 妹妹課題: [2], 野獸友誼: [1], '野獸\n貓圖示': [7] }])).toEqual([12]);
    });

    it('uses the selected temple values and scores research tokens and idols once', () => {
        const base = active(arnak);
        const owl = active(arnak, ['owl']);
        for (const [board, values] of [[base, [2, 6, 11]], [owl, [1, 5, 10]]] as const) {
            expect(board.columns.find(c => c.name === '神廟板塊')?.quickActions?.map(q => q.value)).toEqual(values);
        }
        expect(scores(base, [{ 放大鏡: [11], 筆記本: [3], 神廟板塊: [6, 2], 神像: [4], 空神像槽: [2, 1], 守護者: [2] }])).toEqual([47]);
        expect(scores(owl, [{ 提燈: [7], 神廟板塊: [5, 1] }])).toEqual([13]);
        expect(scores(active(arnak, ['spider']), [{ 祭壇黑石板: [3], 每片扣分: [2], 祭壇獎勵: [4, 3] }])).toEqual([1]);
    });

    it('switches crew, assignment and shard scoring and caps each resource independently', () => {
        expect(scores(active(trickerion, ['basic']), [{ 目前聲望: [42], 學徒: [2], 專家: [1], 剩餘金幣: [8], 碎片: [3] }])).toEqual([54]);
        expect(getStartModeIds(trickerion.scoreboardModes)).toEqual(['dark']);
        const dark = active(trickerion);
        expect(dark.columns.some(c => ['學徒', '專家'].includes(c.name))).toBe(false);
        expect(scores(dark, [{ 剩餘金幣: [63], 碎片: [22], 剩餘特殊指派卡: [11], 三級魔術獎勵: [14, 12] }])).toEqual([86]);
        for (const id of ['power', 'both']) {
            expect(active(trickerion, [id]).columns.some(c => c.name === '碎片')).toBe(false);
        }
    });

    it('rounds the total Dawn of Technology shard award up and caps it at 20', () => {
        for (const id of ['tech', 'academyTech']) {
            const board = active(trickerion, [id]);
            expect(board.columns.filter(c => c.name === '碎片')).toHaveLength(1);
            for (let n = 0; n <= 33; n++) {
                expect(scores(board, [{ 碎片: [n], 剩餘特殊指派卡: [1] }]))
                    .toEqual([Math.min(20, Math.ceil(n * 2 / 3)) + 2]);
            }
        }
    });

    it('awards the lowest tied Academy rank for two through four players', () => {
        for (const id of ['academy', 'both', 'academyTech']) {
            const board = active(trickerion, [id]);
            const flags = (...counts: number[]) => scores(board, counts.map(n => ({ 學院旗幟: [n] })));
            expect(flags(1, 0)).toEqual([8, 0]);
            expect(flags(2, 2)).toEqual([0, 0]);
            expect(flags(3, 2, 0)).toEqual([12, 6, 0]);
            expect(flags(3, 3, 2, 1)).toEqual([10, 10, 5, 0]);
            expect(flags(1, 0, 0, 0)).toEqual([15, 0, 0, 0]);
        }
    });
});

describe('scored awards in published scoreboards', () => {
    // Every other habitat is left at 0, so all players tie there for 1 point each.
    const published = (list: GameTemplate[], bggId: string) =>
        migrateTemplate(list.find(t => String(t.bggId) === bggId)!);

    it.each([
        ['draft', () => cascadia, '山脈'],
        ['zh-TW', () => published(DEFAULT_TEMPLATES, '295947'), '山脈'],
        ['en', () => published(DEFAULT_TEMPLATES_EN, '295947'), 'Mountains'],
    ] as const)('gives no Cascadia second-place habitat bonus with two players (%s)', (_, load, name) => {
        const board = load();
        const bonus = (...sizes: number[]) => {
            const tied = scores(board, sizes.map(() => ({})))[0];
            return scores(board, sizes.map(n => ({ [name]: [n] }))).map((s, i) => s - sizes[i] - tied * 4 / 5);
        };
        expect(bonus(5, 3)).toEqual([2, 0]);
        expect(bonus(5, 5)).toEqual([1, 1]);
        expect(bonus(5, 3, 2)).toEqual([3, 1, 0]);
        expect(bonus(5, 5, 2, 1)).toEqual([2, 2, 0, 0]);
        expect(bonus(5, 3, 3, 1)).toEqual([3, 0, 0, 0]);
    });

    it.each([['zh-TW', DEFAULT_TEMPLATES], ['en', DEFAULT_TEMPLATES_EN]] as const)('scores Coffee Traders co-op majorities (%s)', (_, list) => {
        const board = published(list, '325022');
        const colombia = board.columns.find(c => c.id === 'input_colombia')!.name;
        expect(scores(board, [5, 3].map(n => ({ [colombia]: [n] })))).toEqual([16, 8]);
    });
});
