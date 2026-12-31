import { describe, expect, it } from 'vitest';
import type { GameSession } from '../../../types';
import { correctScores } from '../correctScores';
import { addOnsOf, isExpansionOff, photoGameOf } from '../games';
import type { Option, Question } from '../photoGame';
import { BEGUN, coloursOf, SANCTUARIES } from './crescendo';
import { CRESCENDO_BOARD as template } from './crescendoBoard.fixture';
import { harmonies } from './index';
import { BOARD_MODES, modulesOf } from './modules';
import type { PhotographedBoard } from './readBoard';
import { allowedCell, scoreBoard, type BoardReading, type Cell } from './rules';

const { A, B, C, D } = BOARD_MODES;
const mode = (name: string) => template.scoreboardModes!.options.find(option => option.name === name)!.id;
const WHISPERS = mode('精靈');
const SANCTUARY = mode('保護區');
const play = (...enabledModeIds: string[]) => ({
    id: 's', templateId: template.id, name: '', startTime: 0, status: 'active', enabledModeIds,
    players: ['a', 'b'].map(id => ({ id, name: id, color: '#ff0000', scores: {}, totalScore: 0 })),
}) as unknown as GameSession;

/** `G3`: green, three high; `.`: empty; `BBSS`: a special stack; `*`, `**`: with a whisper alone or beside another cube. */
const cell = (text: string): Cell => {
    const [, stack, stars] = /^([^*]+)(\**)$/.exec(text)!;
    const isSpecial = /^[A-Z]{3,}$/.test(stack);
    return { f: stack[0], h: isSpecial ? stack.length : Number(stack[1] ?? 0), doubt: false, ...(isSpecial ? { stack } : {}), ...(stars ? { whisper: stars.length } : {}) };
};
const row = (cells: string, side = 'A', modules = { sanctuaries: true, whispers: true }): BoardReading => {
    const list = cells.split(' ');
    return { side, modules, cards: [], cells: list.map(cell), near: list.map((_, i) => [i - 1, i + 1].filter(j => list[j])) };
};
/** The first cell with all others around it. */
const around = (cells: string, side = 'A'): BoardReading => {
    const board = row(cells, side);
    return { ...board, near: board.cells.map((_, i) => i ? [0] : board.cells.slice(1).map((_, n) => n + 1)) };
};
const earned = (reading: BoardReading, kind: string) => scoreBoard(reading).items.filter(item => item.kind === kind).map(item => item.points);
const photographed = (board: BoardReading): PhotographedBoard => ({ board, views: [] });

describe('the rules of Crescendo', () => {
    it('knows ten sanctuaries, told apart by their two colours', () => {
        expect(Object.keys(SANCTUARIES)).toHaveLength(10);
        for (const [name, stack] of Object.entries(SANCTUARIES)) {
            expect(coloursOf(stack)).toBe(name);
            expect(new Set([...stack].filter(colour => colour !== 'N')).size + (stack.includes('N') ? 1 : 0)).toBeGreaterThan(1);
        }
        expect(BEGUN).toContain('NSS');
        expect(BEGUN).not.toContain('GNN');
        expect(coloursOf('NSS')).toBeUndefined();
    });

    it('gives a finished sanctuary three points for every neighbour with one of its colours on top', () => {
        expect(earned(around('BBSS B1 S3 GNSS BBBY R1 .'), 'sanctuary')[0]).toBe(9);
        expect(earned(around('NSS N1 S1'), 'sanctuary')).toEqual([]);
    });

    it('leaves sanctuaries out of every landscape, but not out of what stands around a building', () => {
        expect(earned(row('B1 BBSS B1'), 'river')).toEqual([0]);
        expect(earned(row('S1 SSYY'), 'mountain')).toEqual([0]);
        expect(earned(row('Y1 YYGG'), 'field')).toEqual([0]);
        expect(earned(row('GNSS G1'), 'tree')).toEqual([1]);
        expect(earned(row('Y1 BBSS Y1', 'B'), 'island')).toEqual([5]);
        expect(earned(around('R2 BBSS GRNN Y1'), 'building')).toEqual([5]);
    });

    it('counts a whisper by what shares its place', () => {
        expect(earned(row('Y1* G2** B1'), 'whisper')).toEqual([2, 5]);
    });

    it('asks more of a building on side C', () => {
        expect(earned(around('R2 B1 Y1 G1', 'C'), 'building')).toEqual([0]);
        expect(earned(around('R2 B1 Y1 G1 S1', 'C'), 'building')).toEqual([8]);
    });

    it('counts trees and fields of side D off the dry ground or beside water', () => {
        // Cells 0, 1, 2 and 4 are not dry; 3 and 5 are.
        expect(earned(row('G1 . G3 G2 . G2', 'D'), 'tree')).toEqual([2, 9, 0, 0]);
        expect(earned(row('. . . G2 B1 G3', 'D'), 'tree')).toEqual([4, 9]);
        expect(earned(row('. . Y1 Y1 . . Y1 Y1', 'D'), 'field')).toEqual([6, 0]);
        expect(earned(row('. . . . BBSS G3', 'D'), 'tree')).toEqual([0]);
    });

    it('keeps a sanctuary the reader names', () => {
        const read = { ...cell('BBSS'), more: ['B4', 'B1'] };
        expect(allowedCell(read)).toBe(read);
        expect(allowedCell({ f: 'B', h: 4, doubt: false, more: ['B4', 'B1'] })).toMatchObject({ f: 'B', h: 1, doubt: true });
    });
});

describe('the expansion on the scoreboard', () => {
    const entry = photoGameOf(template)!;

    it('is only loaded for plays that use it', () => {
        const readers = (...ids: string[]) => addOnsOf(entry, template, ids);
        expect([readers(A), readers(B), readers(C), readers(A, SANCTUARY)]).toEqual([[], [], ['crescendo'], ['crescendo']]);
        expect([isExpansionOff(entry, template, [A]), isExpansionOff(entry, template, [D])]).toEqual([true, false]);
        const own = { ...template, scoreboardModes: { ...template.scoreboardModes!, options: [{ id: 'x', name: 'x', bggIds: ['472690'] }], columns: [{ requiredModeIds: ['x'], column: { ...template.columns[0], id: 'y', name: 'y' } }] } };
        expect(addOnsOf(entry, own, ['x'])).toEqual(['crescendo']);
        expect(modulesOf(play('x'), own)).toEqual({ sanctuaries: true, whispers: true });
    });

    it('says which modules are in play', () => {
        expect(modulesOf(play(B), template)).toBeUndefined();
        expect(modulesOf(play(C), template)).toEqual({ sanctuaries: false, whispers: false });
        expect(modulesOf(play(A, WHISPERS), template)).toEqual({ sanctuaries: false, whispers: true });
    });

    it.each(['A', 'B', 'C', 'D'])('fills every row of side %s, whichever side was chosen before', side => {
        const reading = photographed({ ...around('R2 B1 Y1* G3 S1 BBSS B1 Y1** B1'), side, near: around('R2 B1 Y1* G3 S1 BBSS B1 Y1** B1').near.map((near, i) => i === 6 ? [...near, 8] : i === 8 ? [...near, 6] : near) });
        const chosen = [side === 'C' ? D : C, WHISPERS, SANCTUARY];
        const next = harmonies.fill(reading, { session: play(...chosen), template }, 'a');
        expect([...next.enabledModeIds!].sort()).toEqual([BOARD_MODES[side], WHISPERS, SANCTUARY].sort());
        const total = harmonies.points(reading, { session: next, template }).reduce((sum, [, points]) => sum + points!, 0);
        expect(next.players[0]).toMatchObject({ totalScore: total, bonusScore: 0 });
        expect(next.players[0].scores.mZG1p7Ot.parts).toEqual([2, 5]);
        expect(next.players[1].scores).toEqual({});
    });

    it('leaves the modules alone where they are chosen by someone else', () => {
        const reading = photographed(row('G3 B1 . S1', 'B'));
        const next = harmonies.fill(reading, { session: play(A), template, isFixed: true }, 'a');
        expect(next.enabledModeIds).toEqual([A]);
        expect(next.players[0]).toMatchObject({ totalScore: 17, bonusScore: 10 });
    });

    it('counts neighbours, not sanctuaries', () => {
        const next = harmonies.fill(photographed(around('BBSS B1 S1 S1 R1')), { session: play(A, SANCTUARY), template }, 'a');
        expect(next.players[0].scores.VdRnuiSX.parts).toEqual([3]);
    });
});

describe('the result picture', () => {
    const hexes = [0.2, 0.26, 0.32].map(x => [[0, -0.03], [0.03, -0.015], [0.03, 0.015], [0, 0.03], [-0.03, 0.015], [-0.03, -0.015]].map(([dx, dy]) => [x + dx, 0.5 + dy] as [number, number]));
    const draw = (more: Partial<BoardReading>) => harmonies.draw({ board: { ...row('G1 S1 B1'), ...more }, views: [{ hexes, tops: null }] }, 0, { width: 1000, height: 1000 }, { session: play(A), template }, true);
    const tile = { stack: 'BBSS', quad: [[0.7, 0.1], [0.9, 0.1], [0.9, 0.3], [0.7, 0.3]] as [number, number][] };
    const cell = (drawing: ReturnType<typeof draw>) => drawing.spots.find(({ key }) => key === 'cell0')!.outline.map(([, y]) => y);

    it('shows a board that lies small among its cards once more, large, with the scores there', () => {
        const [table, board] = draw({ tiles: [tile] }).panels;
        expect(board.y).toBeGreaterThan(table.height);
        expect(board.place[2]).toBeGreaterThan(table.place[2] * 1.2);
        expect(Math.min(...cell(draw({ tiles: [tile] })))).toBeGreaterThan(board.y);
    });

    it('writes the points of a sanctuary on its tile, or on the board where the tile is not seen', () => {
        const heightOf = (tiles: BoardReading['tiles']) => {
            const drawing = draw({ ...row('B1 BBSS G1'), tiles });
            const [, y] = /<text x="[^"]+" y="([^"]+)"[^>]*>3</.exec(drawing.svg)!;
            return [Number(y), drawing.panels[0].height];
        };
        const [onTile, table] = heightOf([tile]);
        expect(onTile).toBeLessThan(table);
        const [onBoard, foot] = heightOf([{ ...tile, stack: 'SSYY' }]);
        expect(onBoard).toBeGreaterThan(foot);
    });

    it('is one photo where the board fills it', () => {
        expect(draw({}).panels).toHaveLength(1);
    });
});

describe('correcting a photo with the expansion', () => {
    const t = (key: string, params: Record<string, string | number> = {}) => [key, ...Object.values(params)].join(' ');
    const reading = photographed({ ...row('B1 S1** .'), cells: [{ ...cell('B1'), more: ['B4', 'B1', 'Y1'] }, { ...cell('S1**'), whisperDoubt: true }, cell('.')] });
    const ask = (n: number, from = reading) => harmonies.ask(from, { key: `cell${n}`, outline: [] }, t as never) as Question<PhotographedBoard>[];
    const keys = (options: Option<any>[]) => options.map(({ key }) => key);

    it('offers the sanctuaries a stack of four can be', () => {
        const [stack] = ask(0);
        expect(new Set(keys(stack.likely))).toEqual(new Set(['B1', 'BBBY', 'BBSS']));
        expect(stack.all.find(({ key }) => key === 'sanctuary')!.then).toHaveLength(10);
        const changed = stack.likely.find(({ key }) => key === 'BBSS')!.change!(reading);
        expect(changed.board.cells[0]).toMatchObject({ f: 'B', h: 4, stack: 'BBSS', doubt: false });
        expect(earned(changed.board, 'sanctuary')).toEqual([3]);
        expect(ask(0, changed)[0].now).toBe('BBSS');
        const back = ask(0, changed)[0].all.find(({ key }) => key === 'B1')!.change!(changed);
        expect(back.board.cells[0].stack).toBeUndefined();
    });

    it('asks for whispers on tokens only, the uncertain question first', () => {
        expect([ask(0), ask(1), ask(2)].map(questions => questions.map(({ key }) => key))).toEqual([['cell', 'whisper'], ['whisper', 'cell'], ['cell']]);
        const alone = ask(1)[0].all[1].change!(reading);
        expect(earned(alone.board, 'whisper')).toEqual([2]);
        expect(alone.board.cells[1].whisperDoubt).toBe(false);
        const session = harmonies.fill(reading, { session: play(A, WHISPERS), template }, 'a');
        const next = correctScores(harmonies, { session, template }, { playerId: 'a', pictures: [], points: [], doubts: 0, reading, modes: session.enabledModeIds }, alone);
        expect(next.players[0].totalScore).toBe(session.players[0].totalScore - 3);
    });

    it('shows neither for a play without the expansion', () => {
        const plain = photographed({ ...reading.board, modules: undefined });
        const [stack, ...more] = ask(0, plain);
        expect([more, stack.all.some(({ key }) => key === 'sanctuary')]).toEqual([[], false]);
        expect(harmonies.points(plain, { session: play(A), template }).map(([kind]) => kind)).toEqual(['tree', 'mountain', 'field', 'building', 'river', 'card']);
    });
});
