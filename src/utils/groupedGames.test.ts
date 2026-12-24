import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../data/templates';
import { DEFAULT_TEMPLATES_EN } from '../data/templates-en';
import cascadiaBoard from '../../scoreboards/zh-TW/cascadia.json';
import coffeeTradersBoard from '../../scoreboards/zh-TW/coffee-traders.json';
import harmoniesBoard from '../../scoreboards/zh-TW/harmonies.json';
import overparkedBoard from '../../scoreboards/zh-TW/overparked.json';
import agricolaBoard from '../../tests/fixtures/scoreboards/agricola.json';
import isleOfCatsBoard from '../../scoreboards/zh-TW/isle-of-cats.json';
import lostRuinsOfArnakBoard from '../../scoreboards/zh-TW/lost-ruins-of-arnak.json';
import trickerionBoard from '../../scoreboards/zh-TW/trickerion.json';
import type { GameTemplate, Player } from '../types';
import { migrateTemplate } from './dataMigration';
import { calculatePlayerTotal, getAutoColumnError } from './scoring';
import { getStartModeIds, isScoreboardModes, resolveScoreboardModes } from './scoreboardModes';

const [cascadia, harmonies, parking, agricola, cats, arnak, trickerion] = [
    cascadiaBoard, harmoniesBoard, overparkedBoard, agricolaBoard,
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
    it.each([harmonies, parking, agricola, cats, arnak, trickerion])('resolves all module combinations in $name', board => {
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

    it('always shows one truck row, including after upgrading with empty or old preferences', () => {
        const { scoreboardModes: config } = parking;
        expect(config!.options).toEqual([{ id: 'o-advanced', name: '進階貨車' }]);
        for (const last of [undefined, [], ['o-basic'], ['o-advanced']]) {
            const board = active(parking, getStartModeIds(config, last));
            const trucks = board.columns.filter(c => c.name === '貨車');
            expect(trucks).toHaveLength(1);
            expect(board.columns[4]).toBe(trucks[0]);
            const advanced = last?.includes('o-advanced');
            expect(trucks[0].id).toBe(advanced ? config!.columns[0].column.id : parking.columns[4].id);
            expect(scores(board, [{ 貨車: [2] }])).toEqual([advanced ? 2 : 8]);
        }
    });

    it('counts surrounded trucks or sums advanced objectives, keeping penalties', () => {
        expect(scores(active(parking), [{ 貨車: [2], '禁停區\n配件': [1], '停車場\n空格': [1] }])).toEqual([5]);
        expect(scores(active(parking, ['o-advanced']), [{ 貨車: [3, 4] }])).toEqual([7]);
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

    it.each([['281259', cats], ['312484', arnak]] as const)('only adds items to the built-in board %s', (bggId, board) => {
        const original = migrateTemplate(DEFAULT_TEMPLATES.find(t => t.bggId === bggId)!);
        // Saving in the editor may trim a name or write isAuto: false; neither changes an item.
        const items = (template: GameTemplate) => template.columns.map(c => ({ ...c, name: c.name.trim(), isAuto: !!c.isAuto }));
        expect(items(active(board))).toEqual(items(original));
    });

    it('scores the solo sister in her own column', () => {
        const solo = active(cats, ['solo']);
        expect(scores(solo, [
            { 公共課題卡: [3], 老鼠: [1] },
            { '妹妹\n第1色': [1], '妹妹\n第2色': [2], '妹妹\n第3色': [3], '妹妹\n第4色': [4], '妹妹\n第5色': [5], 公共課題卡: [2] },
        ])).toEqual([2, 37]);
    });

    it('adds altar points and the tablet penalty for the Spider Temple', () => {
        expect(scores(active(arnak, ['spider']), [{ 神廟板塊: [8], 祭壇獎勵: [4, 3], 黑石板扣分: [4, -3] }])).toEqual([3]);
    });

    it('starts Trickerion with the Dark Alley items and adds crew scoring for the basic game', () => {
        const dark = active(trickerion);
        expect(dark.columns.map(c => c.name)).toEqual(['目前聲望', '剩餘金幣', '碎片', '剩餘特殊指派卡', '36級戲法\n加分']);
        expect(scores(dark, [{ 剩餘金幣: [63], 碎片: [22], 剩餘特殊指派卡: [11], '36級戲法\n加分': [14, 12] }])).toEqual([86]);
        expect(scores(active(trickerion, ['basic']), [{ 目前聲望: [42], 學徒: [2], 專家: [1], 剩餘金幣: [8], 碎片: [3] }])).toEqual([54]);
    });

    it('keeps every Trickerion entry when modules change, replacing only the shard rule', () => {
        const ids = (modes: string[]) => active(trickerion, modes).columns.map(c => c.id);
        const start = ids([]);
        for (const modes of [['basic'], ['academy'], ['tech'], ['power'], ['academy', 'tech'], ['academy', 'power'], ['tech', 'power']]) {
            expect(ids(modes)).toEqual(expect.arrayContaining(start));
        }
        for (const modes of [['power'], ['tech', 'power']]) {
            expect(scores(active(trickerion, modes), [{ 碎片: [9], 剩餘特殊指派卡: [1] }])).toEqual([2]);
        }
        for (let n = 0; n <= 33; n++) {
            expect(scores(active(trickerion, ['tech']), [{ 碎片: [n] }])).toEqual([Math.min(20, Math.ceil(n * 2 / 3))]);
        }
    });

    it('awards the lowest tied Academy rank for two through four players', () => {
        const flags = (...counts: number[]) => scores(active(trickerion, ['academy']), counts.map(n => ({ 學院旗幟: [n] })));
        expect(flags(1, 0)).toEqual([8, 0]);
        expect(flags(2, 2)).toEqual([0, 0]);
        expect(flags(3, 2, 0)).toEqual([12, 6, 0]);
        expect(flags(3, 3, 2, 1)).toEqual([10, 10, 5, 0]);
        expect(flags(1, 0, 0, 0)).toEqual([15, 0, 0, 0]);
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

it('only shortens names and adds a unit to the Coffee Traders board', () => {
    const original = DEFAULT_TEMPLATES.find(t => t.bggId === coffeeTradersBoard.bggId)!;
    const rules = (columns: GameTemplate['columns']) => columns.map(({ name, unit, variableMap, ...rest }) => ({
        ...rest, refs: Object.entries(variableMap ?? {}).map(([key, ref]) => [key, ref.id, ref.mode]),
    }));
    expect(rules(coffeeTradersBoard.columns as GameTemplate['columns'])).toEqual(rules(original.columns));
});
