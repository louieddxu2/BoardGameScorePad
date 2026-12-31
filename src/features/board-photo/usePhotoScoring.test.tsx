import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import { LanguageProvider } from '../../i18n';
import type { GameSession, GameTemplate, PhotoScores, Player } from '../../types';
import { calculateScoreSession } from '../../utils/sessionScoring';
import { createPlayerSessionCapabilities, hostSessionCapabilities, type SessionCapabilities } from '../multiplayer/sessionCapabilities';
import { CRESCENDO_BOARD } from './harmonies/crescendoBoard.fixture';
import { BOARD_MODES } from './harmonies/modules';
import type { BoardResult } from './harmonies/readBoard';
import type { Shot } from './shots';
import './harmonies';
import './PhotoScoreSheet'; // loaded beforehand: the first lazy import is slow here
import { usePhotoScoring } from './usePhotoScoring';

const mocks = vi.hoisted(() => ({
    confirm: vi.fn(), showToast: vi.fn(), readBoard: vi.fn(), save: vi.fn(), close: vi.fn(), remove: vi.fn(),
    originals: [{ name: 'photo again', src: 'photo', naturalWidth: 400, naturalHeight: 300 }],
    kept: [] as PhotoScores[],
    addOns: [] as string[][],
    shots: {} as Record<string, unknown>,
    readerReady: Promise.resolve() as Promise<void>,
}));
vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: mocks.confirm }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../services/imageService', () => ({ imageService: {
    saveImage: mocks.save, getImage: async () => undefined, deleteImage: mocks.remove,
    setPhotoScores: async (scores: PhotoScores) => { mocks.kept.push(scores); },
    getPhotoScores: async (_: string, playerId: string) => mocks.kept.filter(scores => scores.playerId === playerId).pop(),
} }));
vi.mock('../../utils/imageProcessing', () => ({ compressAndResizeImage: async (blob: Blob) => blob }));
vi.mock('./pictureParts', async load => ({
    ...await load<typeof import('./pictureParts')>(), layOver: async (photo: { name: string }) => ({ name: photo.name.replace('photo', 'result') }),
}));
vi.mock('../../hooks/usePhotoImages', () => ({ usePhotoImages: (ids: string[]) => ({ images: ids.map(id => ({ id, url: id })) }) }));
vi.mock('./useOriginals', () => ({ useOriginals: (ids?: string[]) => ids && mocks.originals }));
vi.mock('./shots', () => ({ toPhoto: async (canvas: { name: string }) => canvas.name }));
vi.mock('./harmonies/readBoard', () => ({ readBoard: mocks.readBoard }));
vi.mock('./photoReader', () => ({
    PhotoReader: class { constructor(_: string, readonly addOns: string[]) { mocks.addOns.push(addOns); } broken = false; reading = false; ready = mocks.readerReady; close = mocks.close; },
}));
vi.mock('./BoardCamera', () => ({
    default: ({ playerName, onFirst, onDone, onClose }: any) => {
        const [shot] = React.useState(() => ({ full: { name: `photo of ${playerName}`, width: 400, height: 300 } }));
        mocks.shots[playerName] = shot;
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
/** One tree of this height on a board of a single cell. */
const HEIGHT: Record<number, number> = { 1: 1, 3: 2, 7: 3 };
const result = (points: number, doubts = 0, player = 'a'): BoardResult => ({
    shots: [mocks.shots[player] as Shot],
    reading: {
        board: {
            side: 'A', near: [[]], cards: [], cells: [{ f: 'G', h: HEIGHT[points], doubt: !!doubts, more: [`G${HEIGHT[points]}`, 'G1', 'R2'] }],
        },
        views: [{ tops: [[0.5, 0.5]], hexes: [[[0.4, 0.4], [0.6, 0.4], [0.7, 0.5], [0.6, 0.6], [0.4, 0.6], [0.3, 0.5]]] }],
    },
});

let current: GameSession;
let updates: boolean[];
function Table({ start, capabilities, template: board = template }: { start: GameSession; capabilities: SessionCapabilities; template?: GameTemplate }) {
    const [session, setSession] = useState(start);
    current = session;
    const photo = usePhotoScoring({
        session, template: board, capabilities, onTaken: () => undefined, onView: () => undefined,
        onUpdate: (next, mediaOnly) => { updates.push(!!mediaOnly); setSession(calculateScoreSession(next, board)); },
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
const show = (start: GameSession, capabilities = hostSessionCapabilities, board?: GameTemplate) =>
    render(<LanguageProvider><Table start={start} capabilities={capabilities} template={board} /></LanguageProvider>);
const press = async (name: string) => act(async () => { fireEvent.click(await screen.findByText(name)); });
const openCamera = async (id: string) => { await press(`score ${id}`); await press('Take photo'); };
const photograph = async (id: string) => { await openCamera(id); await press('take'); await press('done'); };

beforeEach(() => {
    vi.stubGlobal('Worker', class {});
    updates = [];
    mocks.kept.length = 0;
    mocks.addOns.length = 0;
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

        await act(async () => finish(result(7, 1)));
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
        expect(current.photos).toEqual(['old', 'photo of a #1', 'result of a #2']);
        expect(mocks.showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'warning', message: expect.stringContaining('7') }));
    });

    it('shows the points of the last photo to that player only', async () => {
        let finish!: (value: BoardResult) => void;
        mocks.readBoard.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        show(game(seat('a'), seat('b')));
        await photograph('a');
        await waitFor(() => expect(current.photos).toHaveLength(2));
        await act(async () => finish(result(7, 1)));
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mocks.kept).toMatchObject([{ playerId: 'a', pictures: ['result of a #2'], originals: ['photo of a #1'], doubts: 1 }]);
        expect(mocks.kept[0].points[0]).toEqual(['tree', 7]);

        await press('score a');
        expect(await screen.findByText('Take a new photo')).toBeTruthy();
        expect(screen.getByRole('dialog').textContent).toContain('7');
        expect(screen.getByRole('dialog').textContent).toContain('1 uncertain');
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
        await act(async () => finish[1](result(3, 0, 'b')));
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
        mocks.readBoard.mockImplementation(async () => result(7));
        show(game(seat('a')), createPlayerSessionCapabilities('a'));
        await photograph('a');
        await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
        expect(updates[updates.length - 1]).toBe(false);
        expect(updates[updates.length - 2]).toBe(true);
    });

    it('loads the expansion only once it is in play, and says when it is not', async () => {
        const play = (side: string) => ({ ...game(seat('a')), templateId: CRESCENDO_BOARD.id, enabledModeIds: [BOARD_MODES[side]] });
        mocks.readBoard.mockRejectedValue(Object.assign(new Error('board'), { code: 'board' }));
        show(play('A'), undefined, CRESCENDO_BOARD);
        await photograph('a');
        await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('turn the expansion on') })));
        expect(mocks.addOns).toEqual([[]]);
        cleanup();

        mocks.showToast.mockClear();
        show(play('D'), undefined, CRESCENDO_BOARD);
        await photograph('a');
        await waitFor(() => expect(mocks.showToast).toHaveBeenCalledOnce());
        expect(mocks.showToast.mock.calls[0][0].message).not.toContain('expansion');
        expect(mocks.addOns[mocks.addOns.length - 1]).toEqual(['crescendo']);
    });

    describe('corrected afterwards', () => {
        const tap = (container: Element) => {
            const place = container.querySelector('[data-place="cell0"]')!;
            fireEvent.pointerDown(place, { isPrimary: true, clientX: 5, clientY: 5 });
            fireEvent.pointerUp(place, { isPrimary: true, clientX: 6, clientY: 5 });
        };
        const correct = async () => {
            let finish!: (value: BoardResult) => void;
            mocks.readBoard.mockReturnValue(new Promise(resolve => { finish = resolve; }));
            show(game(seat('a')));
            await photograph('a');
            await waitFor(() => expect(current.photos).toHaveLength(2));
            await act(async () => finish(result(7, 1)));
            await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('7 open'));
            await press('score a');
            fireEvent.click(await screen.findByLabelText('Correct what was misread in the photo'));
            act(() => tap(document.body));
        };

        it('offers what the place might be and replaces scores and picture only when told to', async () => {
            await correct();
            expect(screen.getByText('Green, 3 high').closest('button')!.getAttribute('aria-pressed')).toBe('true');
            await press('Green, 1 high');
            expect(screen.getByTestId('a').textContent).toBe('7 open');
            await press('Update scores');
            await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('1 open'));
            expect(current.photos).toEqual(['old', 'photo of a #1', 'result again #3']);
            expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('result of a #2');
            expect(mocks.kept[1]).toMatchObject({ pictures: ['result again #3'], originals: ['photo of a #1'], doubts: 0 });
        });

        it('lists every answer when none of them is right', async () => {
            await correct();
            await press('None of these');
            await press('Grey, 2 high');
            await press('Update scores');
            // A mountain without another one beside it earns nothing.
            await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('0 open'));
        });

        it('settles a doubt by choosing the first answer, and changes nothing when closed', async () => {
            await correct();
            await press('Green, 3 high');
            mocks.confirm.mockResolvedValue(true);
            const [, corrector] = screen.getAllByLabelText('Close');
            await act(async () => { fireEvent.click(corrector); });
            expect(mocks.confirm).toHaveBeenCalledOnce();
            expect(screen.queryByText('Update scores')).toBeNull();
            expect(mocks.kept).toHaveLength(1);
        });
    });
});
