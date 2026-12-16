import { describe, expect, it } from 'vitest';
import type { GameSession, GameTemplate } from '../types';
import { COLORS } from '../colors';
import { createHistoryRecord, createNewSession, sessionHasPlayData } from './sessionRecords';

const board: GameTemplate = {
    id: 'board', name: 'Game', createdAt: 1, bggId: '13', supportedColors: [COLORS[3]],
    columns: [{ id: 'c', name: 'Points', formula: 'a1', inputType: 'keypad', isScoring: true }],
};

describe('createNewSession', () => {
    it('keeps virtual winners while remembering one human', () => {
        const session = createNewSession(board, 1, 'Player', { scoringRule: 'HIGHEST_WINS', opponentCount: 2 });
        expect(session.players.map(p => !!p.isVirtual)).toEqual([false, true, true]);
        session.players[0].totalScore = 87;
        session.players[1].totalScore = 92;
        const record = createHistoryRecord(session, board, [board.id], undefined, 99);
        expect(record.winnerIds).toEqual([session.players[1].id]);
        expect(record.snapshotTemplate?.lastPlayerCount).toBe(1);
        expect(record.players[1].isVirtual).toBe(true);
        session.players[1].humanIdentity = { name: 'Alice', linkedPlayerId: 'saved-a' };
        expect(sessionHasPlayData(session)).toBe(true);
        expect(createHistoryRecord(session, board, [board.id], undefined, 99).players[1]).not.toHaveProperty('humanIdentity');
    });

    it('ignores a solo configuration when starting with multiple humans', () => {
        const session = createNewSession(board, 2, 'Player', { scoringRule: 'HIGHEST_WINS', opponentCount: 2 });
        expect(session.players).toHaveLength(2);
        expect(session.players.some(p => p.isVirtual)).toBe(false);
    });

    it('creates default seats with the board’s preferred colors first', () => {
        const session = createNewSession(board, 3, 'Player', { scoringRule: 'LOWEST_WINS', location: 'Home' });
        expect(session.players.map(p => [p.id, p.name])).toEqual([['player_1', 'Player 1'], ['player_2', 'Player 2'], ['player_3', 'Player 3']]);
        expect(session.players.map(p => p.color)).toEqual([COLORS[3], ...COLORS.filter(c => c !== COLORS[3]).slice(0, 2)]);
        expect(session).toMatchObject({ templateId: 'board', name: 'Game', bggId: '13', status: 'active', scoringRule: 'LOWEST_WINS', location: 'Home' });
    });

    it('leaves image boards without player ink and honours a start time', () => {
        const session = createNewSession({ ...board, hasImage: true }, 2, '玩家', { scoringRule: 'HIGHEST_WINS', startTimeStr: '18:45' });
        expect(session.players.map(p => p.color)).toEqual(['transparent', 'transparent']);
        const start = new Date(session.startTime);
        expect([start.getHours(), start.getMinutes()]).toEqual([18, 45]);
    });
});

describe('sessionHasPlayData', () => {
    const empty = createNewSession(board, 2, 'Player', { scoringRule: 'HIGHEST_WINS', location: 'Cafe' });
    it.each<[string, Partial<GameSession>]>([
        ['a score', { players: [{ ...empty.players[0], scores: { c: { parts: [3] } } as any }, empty.players[1]] }],
        ['a linked player', { players: [{ ...empty.players[0], linkedPlayerId: 'saved' }, empty.players[1]] }],
        ['a saved player seat', { players: [{ ...empty.players[0], id: 'saved-id' }, empty.players[1]] }],
        ['a photo', { photos: ['photo'] }],
        ['a note', { note: ' done ' }],
    ])('counts %s', (_label, change) => expect(sessionHasPlayData({ ...empty, ...change })).toBe(true));

    it('ignores untouched seats, a blank note and the location', () => {
        expect(sessionHasPlayData({ ...empty, note: '   ' })).toBe(false);
    });

    it('ignores the expansions a play started with and counts a change to them', () => {
        const carried = createNewSession(board, 2, 'Player', { scoringRule: 'HIGHEST_WINS', enabledModeIds: ['a', 'b'] });
        expect(carried).toMatchObject({ enabledModeIds: ['a', 'b'], initialModeIds: ['a', 'b'] });
        expect(sessionHasPlayData(carried)).toBe(false);
        expect(sessionHasPlayData({ ...carried, enabledModeIds: ['b', 'a'] })).toBe(false);
        expect(sessionHasPlayData({ ...carried, enabledModeIds: ['a'] })).toBe(true);
        expect(sessionHasPlayData({ ...empty, enabledModeIds: ['a'] })).toBe(true);
    });
});

describe('createHistoryRecord', () => {
    const session = { ...createNewSession(board, 2, 'Player', { scoringRule: 'HIGHEST_WINS', location: ' Home ' }), note: 'n' };

    it('records the play with a detached snapshot and a trimmed location', () => {
        const record = createHistoryRecord(session, board, [board.id], undefined, 99);
        expect(record).toMatchObject({ id: session.id, gameName: 'Game', bggId: '13', endTime: 99, updatedAt: 99, location: 'Home', note: 'n', scoringRule: 'HIGHEST_WINS' });
        expect(record.snapshotTemplate).toEqual({ ...board, lastPlayerCount: 2 });
        expect(record.snapshotTemplate).not.toBe(board);
    });

    it('prefers the location chosen at the end, even when cleared', () => {
        expect(createHistoryRecord(session, board, [board.id], ' Park ', 1).location).toBe('Park');
        expect(createHistoryRecord(session, board, [board.id], '', 1).location).toBe('');
    });
});
