import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../../data/templates';
import { DEFAULT_TEMPLATES_EN } from '../../../data/templates-en';
import type { GameSession, Player } from '../../../types';
import { photoGameOf } from '../games';
import { scoreCard } from './cards';
import { fillTiles, missesCards, scoreTiles } from './fillTiles';
import { Board, largestLand, type Animal, type Tile } from './tiles';

const zh = DEFAULT_TEMPLATES.find(template => template.bggId === '295947')!;
const en = DEFAULT_TEMPLATES_EN.find(template => template.bggId === '295947')!;

const tile = (q: number, r: number, token: Tile['token'] = '', sides = 'pppppp'): Tile =>
    ({ at: [q, r], sides, token, doubt: false, unsure: false, hex: [], mid: [0, 0] });
/** Rows of tiles, each half a tile to the right of the one above; `.` has no token, a blank is no tile. */
const map = (...rows: string[]) => rows.flatMap((row, r) => [...row].flatMap((c, q) =>
    c === ' ' ? [] : [tile(q, r, c === '.' ? '' : c as Animal)]));
const points = (card: string, ...rows: string[]) =>
    scoreCard(new Board(map(...rows)), card).groups.reduce((total, group) => total + group.points, 0);

const seat = (id: string, more: Partial<Player> = {}): Player =>
    ({ id, name: id, color: '#ff0000', scores: {}, totalScore: 0, ...more });
const game = (modes: string[] = [], player: Partial<Player> = {}) => ({
    id: 's', templateId: zh.id, name: '', startTime: 0, status: 'active', enabledModeIds: modes, players: [seat('a', player), seat('b')],
}) as unknown as GameSession;
const mode = (name: string) => zh.scoreboardModes!.options.find((option: { name: string }) => option.name === name)!.id;

describe('the scoring cards of Cascadia', () => {
    it.each([
        ['bA', 4, ['bb..b']], ['bA', 11, ['bb.bb']], ['bA', 0, ['bbb']],
        ['bB', 10, ['bbb.b']], ['bB', 0, ['bbbb']],
        ['bC', 7, ['b.bb']], ['bC', 18, ['b.bb.bbb']], ['bC', 0, ['bbbb']],
        ['bD', 26, ['bb.bbb.bbbb']],
        // A line of three and one apart beat two pairs; a line of five is four and one.
        ['eA', 11, ['eee.e']], ['eA', 15, ['eeeee']], ['eA', 10, ['ee', 'ee']],
        ['eB', 13, ['ee', 'ee']], ['eB', 9, ['ee', 'e']], ['eB', 7, ['eee']],
        ['eC', 12, ['ee.ee.ee']], ['eC', 28, ['eeeeeeeee']],
        ['eD', 21, [' ee', 'e e', 'ee ']], ['eD', 8, [' ee', 'e  ']], ['eD', 7, ['eee']],
        ['sA', 13, ['sss.ss']], ['sA', 25, ['ssssssss']], ['sA', 8, ['ss', 's']], ['sA', 0, [' s', 'ssss']],
        ['sB', 17, ['ssssss']], ['sC', 10, ['sss.ss']], ['sD', 6, ['bsssx', 'h']], ['sD', 0, ['bssx']],
        ['hA', 5, ['h.h.hh']], ['hB', 5, ['h  h']], ['hB', 0, ['h.', '..h']], ['hC', 6, ['h.h.h']], ['hC', 0, ['hh']],
        ['hD', 7, ['hbeh']], ['hD', 0, ['h..h']], ['hD', 8, ['hbh.hsh']],
        ['xA', 3, ['bxe', 's']], ['xA', 4, ['bxxe']], ['xB', 3, ['bxe', 'b']], ['xC', 3, ['bxe', 'bx']],
        ['xD', 7, ['bxxe', 'be']], ['xD', 0, ['bx']],
    ] as [string, number, string[]][])('%s gives %i points for %j', (card, expected, rows) => {
        expect(points(card, ...rows)).toBe(expected);
    });

    it('joins lands only through the side two tiles share', () => {
        const board = new Board([tile(0, 0, '', 'mrrrmm'), tile(1, 0, '', 'rrrmmm'), tile(2, 0, '', 'mmmppp'), tile(3, 0, '', 'mmmmmm')]);
        expect(largestLand(board, 'm')).toEqual([0, 1]);
        expect(largestLand(board, 'r')).toHaveLength(1);
        expect(largestLand(board, 'f')).toEqual([]);
    });
});

describe('Cascadia scores from a photo', () => {
    const tiles = map('bb.ss', 'eeexh', '..h.b');

    it.each(['A', 'B', 'C', 'D'])('fills the columns of card %s with the points shown on the picture', letter => {
        const names = ['熊', '鹿', '鮭魚', '鷹', '狐狸'].map(animal => mode(`${animal} ${letter}`));
        const session = game(names);
        const scores = scoreTiles(session, zh, tiles);
        expect(missesCards(scores)).toBe(false);
        const shown = Object.values(scores.animals).flat().reduce((total, group) => total + group.points, tiles.length);
        const result = fillTiles(session, zh, 'a', tiles);
        // Alone with the only recorded lands, the player also has the largest one.
        const bonus = fillTiles(game(), zh, 'a', tiles).players[0].totalScore - tiles.length;
        expect(result.players[0].totalScore - bonus).toBe(shown);
        expect(result.players[1].scores).toEqual({});
    });

    it('leaves animals without a card, nature tokens and corrections to the player', () => {
        const cone = '9a0cdb56-5c72-4d61-ae61-66d282bad06c';
        const bears = 'ccd5706b-9835-47cf-ac7c-b4a05d6c9297';
        const before = game([], { bonusScore: 2, scores: { [cone]: { parts: [3] }, [bears]: { parts: [11] } } });
        expect(missesCards(scoreTiles(before, zh, tiles))).toBe(true);
        for (const template of [zh, en]) {
            const { scores, bonusScore } = fillTiles(before, template, 'a', tiles).players[0];
            expect(scores[cone].parts).toEqual([3]);
            expect(scores[bears].parts).toEqual([11]);
            expect(scores['de60965d-ca07-462e-bed9-815dc62c6535'].parts).toEqual([tiles.length]);
            expect(scores['5e2dc996-fb34-40ef-ac48-7f28f1374e30'].parts).toEqual([0]);
            expect(bonusScore).toBe(2);
        }
    });

    it('is offered for both languages', () => {
        expect([zh, en].map(template => photoGameOf(template)?.reader)).toEqual(['cascadia', 'cascadia']);
    });
});
