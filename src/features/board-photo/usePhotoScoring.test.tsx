import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import { LanguageProvider } from '../../i18n';
import type { GameSession, PhotoScores, Player } from '../../types';
import { calculateScoreSession } from '../../utils/sessionScoring';
import { createPlayerSessionCapabilities, hostSessionCapabilities, type SessionCapabilities } from '../multiplayer/sessionCapabilities';
import type { BoardResult } from './harmonies/readBoard';
import './harmonies';
import './PhotoScoreSheet'; // loaded beforehand: the first lazy import is slow here
import { usePhotoScoring } from './usePhotoScoring';

const mocks = vi.hoisted(() => ({
    confirm: vi.fn(), showToast: vi.fn(), readBoard: vi.fn(), save: vi.fn(), close: vi.fn(),
    kept: [] as PhotoScores[],
    readerReady: Promise.resolve() as Promise<void>,
}));
vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: mocks.confirm }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../services/imageService', () => ({ imageService: {
    saveImage: mocks.save, getImage: async () => undefined,
    setPhotoScores: async (scores: PhotoScores) => { mocks.kept.push(scores); },
    getPhotoScores: async (_: string, playerId: string) => mocks.kept.filter(scores => scores.playerId === playerId).pop(),
} }));
vi.mock('../../utils/imageProcessing', () => ({ compressAndResizeImage: async (blob: Blob) => blob }));
vi.mock('./shots', () => ({ toPhoto: async (canvas: { name: string }) => canvas.name }));
vi.mock('./harmonies/readBoard', () => ({ readBoard: mocks.readBoard }));
vi.mock('./photoReader', () => ({
    PhotoReader: class { broken = false; reading = false; ready = mocks.readerReady; close = mocks.close; },
}));
vi.mock('./BoardCamera', () => ({
    default: ({ playerName, onFirst, onDone, onClose }: any) => {
        const shot = { full: { name: `photo of ${playerName}` } };
        const second = React.useRef<any>();
        return <div data-testid="camera">
            <button onClick={() => onFirst(shot, new Promise((resolve, reject) => { second.current = { resolve, reject }; }), () => undefined)}>take</button>
            <button onClick={() => { second.current.resolve(null); onDone([shot]); }}>done</button>
            <button onClick={() => { second.current?.reject(new Error('left')); onClose(); }}>leave</button>
        </div>;
    },
}));

const template = DEFAULT_TEMPLATES.find(candidate => candidate.bggId === '414317')!;
const seat = (id: string, more: Partial<Player> = {}): Player => ({ id, name: id, color: '#ff0000', scores: {}, totalScore: 0, ...more });
const game = (...players: Player[]) =>
    ({ id: 's', templateId: template.id, name: '', startTime: 0, status: 'active', players, photos: ['old'] }) as unknown as GameSession;
const result = (points: number, doubts = 0): BoardResult => ({
    doubts, points: [['tree', points], ['mountain', 0]], pictures: [{ name: 'result' } as unknown as HTMLCanvasElement],
    reading: { side: 'A', near: [], cells: [], cards: [], items: [{ kind: 'tree', cells: [0], points }] },
});

let current: GameSession;
let updates: boolean[];
function Table({ start, capabilities }: { start: GameSession; capabilities: SessionCapabilities }) {
    const [session, setSession] = useState(start);
    current = session;
    const photo = usePhotoScoring({
        session, template, capabilities, onTaken: () => undefined, onView: () => undefined,
        onUpdate: (next, mediaOnly) => { updates.push(!!mediaOnly); setSession(calculateScoreSession(next, template)); },
    });
    return <>
        {session.players.map(player => <div key={player.id}>
            <button disabled={!photo.open} onClick={() => photo.open?.(player.id)}>{`score ${player.id}`}</button>
            <span data-testid={player.id}>{`${photo.reading.has(player.id) ? 'reading' : player.totalScore} ${photo.capabilities.canEditTotal(player.id)
                && photo.capabilities.canEditScore(player.id, template.columns[0]) ? 'open' : 'locked'}`}</span>
        </div>)}
        {photo.view}
    </>;
}
const show = (start: GameSession, capabilities = hostSessionCapabilities) =>
    render(<LanguageProvider><Table start={start} capabilities={capabilities} /></LanguageProvider>);
const press = async (name: string) => act(async () => { fireEvent.click(await screen.findByText(name)); });
const openCamera = async (id: string) => { await press(`score ${id}`); await press('Take photo'); };
const photograph = async (id: string) => { await openCamera(id); await press('take'); await press('done'); };

beforeEach(() => {
    vi.stubGlobal('Worker', class {});
    updates = [];
    mocks.kept.length = 0;
    Object.values(mocks).forEach(mock => { if (vi.isMockFunction(mock)) mock.mockReset(); });
    let count = 0;
    mocks.save.mockImplementation(async (blob: unknown) => ({ id: `${blob} #${++count}` }));
    mocks.readerReady = Promise.resolve();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('scoring from photos', () => {
    it('locks only the photographed player until the scores are in, and keeps the photos', async () => {
        let finish!: (value: BoardResult) => void;
        mocks.readBoard.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        show(game(seat('a'), seat('b')));
        await photograph('a');
        expect(screen.queryByTestId('camera')).toBeNull();
        expect(screen.getByTestId('a').textContent).toBe('reading locked');
        expect(screen.getByTestId('b').textContent).toBe('0 open');
        await waitFor(() => expect(current.photos).toEqual(['old', 'photo of a #1']));

        await act(async () => finish(result(7, 2)));
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
        expect(current.photos).toEqual(['old', 'photo of a #1', 'result #2']);
        expect(mocks.showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'warning', message: expect.stringContaining('7') }));
    });

    it('shows the points of the last photo to that player only', async () => {
        let finish!: (value: BoardResult) => void;
        mocks.readBoard.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        show(game(seat('a'), seat('b')));
        await photograph('a');
        await waitFor(() => expect(current.photos).toHaveLength(2));
        await act(async () => finish(result(7, 2)));
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mocks.kept).toEqual([{ playerId: 'a', pictures: ['result #2'], points: [['tree', 7], ['mountain', 0]], doubts: 2 }]);

        await press('score a');
        expect(await screen.findByText('Take a new photo')).toBeTruthy();
        expect(screen.getByRole('dialog').textContent).toContain('7');
        expect(screen.getByRole('dialog').textContent).toContain('2 uncertain');
        await press('score b');
        expect(await screen.findByText('Take photo')).toBeTruthy();
        expect(screen.queryByText('Take a new photo')).toBeNull();
    });

    it('takes the next player\'s photo while the first is still being read, one after the other', async () => {
        const finish: ((value: BoardResult) => void)[] = [];
        mocks.readBoard.mockImplementation(() => new Promise(resolve => { finish.push(resolve); }));
        show(game(seat('a'), seat('b')));
        await photograph('a');
        await photograph('b');
        expect(finish).toHaveLength(1);
        expect(screen.getByTestId('b').textContent).toBe('reading locked');
        await act(async () => finish[0](result(7)));
        await waitFor(() => expect(finish).toHaveLength(2));
        expect(screen.getByTestId('a').textContent).toBe('7 open');
        await act(async () => finish[1](result(3)));
        await waitFor(() => expect(screen.getByTestId('b').textContent).toBe('3 open'));
        expect(screen.getByTestId('a').textContent).toBe('7 open');
    });

    it('unlocks the player and leaves the scores alone when a photo cannot be read', async () => {
        mocks.confirm.mockResolvedValue(true);
        mocks.readBoard.mockRejectedValue(Object.assign(new Error('board'), { code: 'board' }));
        show(game(seat('a', { scores: { landscape: { parts: [3] } }, totalScore: 3 })));
        await photograph('a');
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('3 open'));
        expect(mocks.showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
        await waitFor(() => expect(current.photos).toContain('photo of a #1'));
    });

    it('forgets the photo when the player leaves the camera', async () => {
        mocks.readBoard.mockImplementation(async (_: unknown, __: unknown, second: Promise<unknown>) => { await second; return result(7); });
        show(game(seat('a')));
        await openCamera('a');
        await press('take');
        await press('leave');
        expect(screen.getByTestId('a').textContent).toBe('0 open');
        expect(mocks.save).not.toHaveBeenCalled();
        expect(mocks.showToast).not.toHaveBeenCalled();
    });

    it('asks before replacing scores', async () => {
        mocks.confirm.mockResolvedValue(false);
        show(game(seat('a', { bonusScore: 5, totalScore: 5 })));
        await openCamera('a');
        expect(mocks.confirm).toHaveBeenCalledOnce();
        expect(screen.queryByTestId('camera')).toBeNull();
    });

    it('stores a guest\'s photos on the device before sending the scores', async () => {
        mocks.readBoard.mockResolvedValue(result(7));
        show(game(seat('a')), createPlayerSessionCapabilities('a'));
        await photograph('a');
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
        expect(updates[updates.length - 1]).toBe(false);
        expect(updates[updates.length - 2]).toBe(true);
    });
});
