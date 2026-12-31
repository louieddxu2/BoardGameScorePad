import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import type { GameSession, PhotoScores } from '../../types';
import { cascadia } from './cascadia';
import type { Tile } from './cascadia/tiles';
import { correctScores } from './correctScores';
import { harmonies } from './harmonies';
import type { PhotographedBoard } from './harmonies/readBoard';
import type { Card } from './harmonies/rules';
import type { Option, PhotoGame, Question } from './photoGame';

const t = (key: string, params: Record<string, string | number> = {}) => [key, ...Object.values(params)].join(' ');
const keys = (options: Option<any>[]) => options.map(({ key }) => key);
const change = <R,>(reading: R, { likely, all }: Question<R>, ...path: string[]): R => {
    let options = [...likely, ...all];
    let found!: Option<R>;
    for (const key of path) { found = options.find(option => option.key === key)!; options = found.then ?? []; }
    return found.change!(reading);
};
const templateOf = (bggId: string) => DEFAULT_TEMPLATES.find(template => template.bggId === bggId)!;
const sessionOf = (bggId: string, more = {}) => ({
    id: 's', templateId: templateOf(bggId).id, name: '', startTime: 0, status: 'active',
    players: ['a', 'b'].map(id => ({ id, name: id, color: '#ff0000', scores: {}, totalScore: 0 })), ...more,
}) as unknown as GameSession;
const pointsOf = (game: PhotoGame, reading: unknown, session: GameSession, bggId: string) =>
    Object.fromEntries(game.points(reading, { session, template: templateOf(bggId) }));

describe('correcting a Cascadia tile', () => {
    /** A tile of the size of one unit at its place, with side n between corner n - 1 and n. */
    const hexAt = (q: number, r: number) => [30, 90, 150, 210, 270, 330].map(angle => {
        const turn = angle / 180 * Math.PI;
        return [q + r / 2 + Math.cos(turn) / Math.sqrt(3), r * Math.sqrt(3) / 2 + Math.sin(turn) / Math.sqrt(3)] as [number, number];
    });
    const tile = (q: number, r: number, more: Partial<Tile> = {}): Tile =>
        ({ at: [q, r], sides: 'ffffff', token: '', doubt: false, unsure: false, hex: hexAt(q, r), mid: [q + r / 2, r], ...more });
    const tiles = [tile(0, 0, { sides: 'fffmmm', token: 'e', lands: ['fffmmm', 'fffrrr', 'mmmmmm', 'ffffff'], kinds: 'exbsh', doubt: true }), tile(1, 0)];
    const ask = (reading: Tile[], key: string) => cascadia.ask(reading, { key, outline: hexAt(0, 0) }, t) as Question<Tile[]>[];

    it('offers the likeliest answers in the order all of them are listed', () => {
        const [land, animal] = ask(tiles, '0,0');
        expect([land.now, keys(land.likely)]).toEqual(['fffmmm', ['mmmmmm', 'fffmmm', 'fffrrr']]);
        expect([animal.now, keys(animal.likely)]).toEqual(['e', ['b', 'e', 'x']]);
        expect(land.all).toHaveLength(16);
        expect(new Set(keys(land.all.find(({ key }) => key === 'fr')!.then!)).size).toBe(6);
        expect(keys(animal.all)).toEqual(['b', 'e', 's', 'h', 'x', 'none']);
        expect(change(tiles, land, 'fffrrr')[0]).toMatchObject({ sides: 'fffrrr', doubt: false });
        expect(change(tiles, animal, 'none')[0]).toMatchObject({ token: '', doubt: true });
    });

    it('puts the uncertain question on top', () => {
        expect(ask([{ ...tiles[0], doubt: false, unsure: true }], '0,0').map(({ key }) => key)).toEqual(['animal', 'land']);
    });

    it('adds an overlooked tile where it lies and takes away one that is not there', () => {
        const session = sessionOf('295947');
        const drawing = cascadia.draw(tiles, 0, { width: 1, height: 1 }, { session, template: templateOf('295947') }, true);
        expect(drawing.spots.filter(({ empty }) => empty)).toHaveLength(8);
        const [land, ...none] = ask(tiles, '2,0');
        expect([none, land.likely]).toEqual([[], []]);
        const more = change(tiles, land, 'mf', 'mmmfff');
        expect(more[2]).toMatchObject({ at: [2, 0], sides: 'mmmfff' });
        more[2].hex.forEach((corner, n) => corner.forEach((v, axis) => expect(v).toBeCloseTo(hexAt(2, 0)[n][axis], 5)));
        expect(pointsOf(cascadia, more, session, '295947').f).toBe(3);
        const less = change(more, ask(more, '1,0')[0], 'none');
        expect(pointsOf(cascadia, less, session, '295947').f).toBe(1);
        // It can be brought back.
        expect(keys(ask(less, '1,0')[0].all)).not.toContain('none');
        expect(change(less, ask(less, '1,0')[0], 'ffffff')[1].gone).toBe(false);
    });
});

describe('correcting Harmonies', () => {
    const cell = (f: string, h: number, more: string[] = []) => ({ f, h, doubt: true, more });
    const place = { quad: [], mid: [0, 0], down: [0, 0] } as unknown as Card;
    const reading: PhotographedBoard = {
        views: [], board: {
            side: 'A', near: [[1], [0]], cells: [cell('S', 1, ['S1', '.', 'S4', 'N3', 'S2']), cell('.', 0)],
            cards: [{ ...place, score: 14, sure: false, more: [15, 9] }, { ...place, name: 'grey2', placed: false, score: null, sure: true }],
        },
    };
    const ask = (key: string, from = reading) => harmonies.ask(from, { key, outline: [] }, t)[0] as Question<PhotographedBoard>;

    it('puts lower stacks before higher ones, however likely they are', () => {
        expect(keys(ask('cell0').likely)).toEqual(['.', 'S1', 'S2']);
        expect(keys(ask('cell1').likely)).toEqual(['.']);
        expect(ask('cell0').all).toHaveLength(13);
        expect(change(reading, ask('cell1'), 'S3').board.cells[1]).toMatchObject({ f: 'S', h: 3, doubt: false });
        expect(change(reading, ask('cell0'), '.').board.cells[0]).toMatchObject({ f: '.', h: 0 });
    });

    it('corrects the points of a card and what kind of card it is', () => {
        expect(keys(ask('card0').likely)).toEqual(['9', '14', '15']);
        expect(change(reading, ask('card0'), '15').board.cards[0]).toMatchObject({ score: 15, sure: true });
        const spirit = change(reading, ask('card0'), 'spirit', 'blue1true');
        expect(ask('card0', spirit).now).toBe('blue1true');
        expect(change(reading, ask('card1'), 'grey2true').board.cards[1].placed).toBe(true);
        expect(change(reading, ask('card1'), 'number', '9').board.cards[1]).toMatchObject({ score: 9, name: undefined });
    });

    it('changes only the scores the correction is about', () => {
        const template = templateOf('414317');
        const { session, scores } = filled();
        const cards = '693fa3df-cbef-4645-a3d2-bc260e97dabf';
        const before = session.players[0];
        const typed = { ...session, players: [{ ...before, bonusScore: 2, scores: { ...before.scores, [cards]: { parts: [14, 4] } } }, session.players[1]] };
        const next = correctScores(harmonies, { session: typed, template }, scores, change(reading, ask('cell1'), 'S3')).players[0];
        expect(next.scores.animals.parts).toEqual([1, 7]);
        expect(next.scores[cards].parts).toEqual([14, 4]);
        expect(next.bonusScore).toBe(2);

        function filled() {
            const start = harmonies.fill(reading, { session: sessionOf('414317'), template }, 'a');
            return { session: start, scores: { playerId: 'a', pictures: [], points: [], doubts: 0, reading } as PhotoScores };
        }
    });
});
