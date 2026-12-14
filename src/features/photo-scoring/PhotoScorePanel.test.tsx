import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n';
import { ToastProvider } from '../../hooks/useToast';
import { _resetActiveCountForTesting } from '../../hooks/useModalBackHandler';
import { createPlayerSessionCapabilities, hostSessionCapabilities } from '../multiplayer/sessionCapabilities';
import PhotoScorePanel from './PhotoScorePanel';
import type { GameSession, GameTemplate } from '../../types';
import { readPhoto } from './readPhoto';
import type { PhotoPlan } from './scoreInputs';

vi.mock('./readPhoto', () => ({ readPhoto: vi.fn() }));
const album = vi.hoisted(() => ({ images: [{ id: 'test', url: 'blob:album' }] }));
vi.mock('../../hooks/usePhotoImages', () => ({
    usePhotoImages: () => album,
}));

const template: GameTemplate = {
    id: 'board', name: 'Market', createdAt: 1,
    columns: [{ id: 'coins', name: 'Coins', inputType: 'keypad', isScoring: true, formula: '[a1/c2]×c1', constants: { c1: 1, c2: 4 } }],
};
const session: GameSession = {
    id: 's', name: template.name, templateId: template.id, status: 'active', startTime: 1, scoringRule: 'HIGHEST_WINS',
    players: ['Ava', 'Bo'].map((name, i) => ({ id: name, name, color: i ? 'red' : 'blue', totalScore: 0, scores: {} })),
};

const onApply = vi.fn(async (_session: GameSession) => {});
const onClose = vi.fn();
const result = (plan: PhotoPlan) => ({
    agreed: plan.cells.map(cell => ({ cell, values: [cell.seat * 7], evidence: 'visible tokens' })),
    unconfirmed: [],
});
const view = (game = session, capabilities = hostSessionCapabilities) =>
    <LanguageProvider><ToastProvider><PhotoScorePanel session={game} template={template}
        capabilities={capabilities} onApply={onApply} onClose={onClose} /></ToastProvider></LanguageProvider>;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const start = () => {
    click('Photos from this game 1');
    click('Fill scores automatically');
};

describe('score from photo panel', () => {
    beforeEach(() => {
        album.images[0].url = 'blob:album';
        localStorage.setItem('app_language', 'en');
        vi.clearAllMocks();
        vi.mocked(readPhoto).mockImplementation(async (_url, plan) => result(plan));
    });
    afterEach(() => {
        cleanup();
        _resetActiveCountForTesting();
        vi.restoreAllMocks();
    });

    it('fills all verified empty cells in one update and lets the scoreboard compute points', async () => {
        render(view());
        start();
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
        expect(onApply).toHaveBeenCalledOnce();
        const next = onApply.mock.calls[0][0];
        expect(next.players.map(p => p.scores.coins.parts)).toEqual([[7], [14]]);
        expect(next.players.map(p => p.totalScore)).toEqual([1, 3]);
        expect(next.winnerIds).toEqual(['Bo']);
    });

    it('only submits the chosen player and releases the uploaded image', async () => {
        const revoke = vi.fn();
        const original = globalThis.URL;
        vi.stubGlobal('URL', class extends original {
            static createObjectURL = () => 'blob:camera';
            static revokeObjectURL = revoke;
        });
        try {
            const { unmount } = render(view());
            click('Bo');
            fireEvent.change(document.querySelector('input[capture]')!, {
                target: { files: [new File(['x'], 'camera.jpg', { type: 'image/jpeg' })] },
            });
            expect(readPhoto).not.toHaveBeenCalled();
            click('Fill scores automatically');
            await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
            expect(vi.mocked(readPhoto).mock.calls[0][1].cells.map(c => c.player.id)).toEqual(['Bo']);
            expect(onApply.mock.calls[0][0].players[0].scores).toEqual({});
            unmount();
            expect(revoke).toHaveBeenCalledWith('blob:camera');
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('keeps existing zero and single readings opt-in and applies only what was checked', async () => {
        const players = [{ ...session.players[0], scores: { coins: { parts: [0] } } }, session.players[1]];
        vi.mocked(readPhoto).mockImplementation(async (_url, plan) => {
            const [a, b] = result(plan).agreed;
            return { agreed: [a], unconfirmed: [b] };
        });
        render(view({ ...session, players }));
        start();
        expect(await screen.findByText('Current entry 0')).toBeVisible();
        expect(screen.getByText('Read only once')).toBeVisible();
        expect(onApply).not.toHaveBeenCalled();
        expect(screen.getByRole('checkbox', { name: 'Ava · Coins' })).not.toBeChecked();
        fireEvent.click(screen.getByRole('checkbox', { name: 'Bo · Coins' }));
        click('Fill selected (1)');
        await waitFor(() => expect(onApply).toHaveBeenCalledOnce());
        expect(onApply.mock.calls[0][0].players[0].scores.coins.parts).toEqual([0]);
        expect(onApply.mock.calls[0][0].players[1].scores.coins.parts).toEqual([14]);
    });

    it('invalidates a review after a different photo revision replaces its source', async () => {
        vi.mocked(readPhoto).mockImplementation(async (_url, plan) => ({ agreed: [result(plan).agreed[0]], unconfirmed: [] }));
        const { rerender } = render(view());
        start();
        expect(await screen.findByRole('button', { name: 'Fill selected (1)' })).toBeEnabled();
        album.images[0].url = 'blob:replaced';
        rerender(view());
        expect(screen.getByRole('alert')).toHaveTextContent('changed');
        expect(screen.getByRole('button', { name: 'Fill selected (1)' })).toBeDisabled();
        expect(onApply).not.toHaveBeenCalled();
    });

    it('does not expand a removed player selection to the entire table', () => {
        const { rerender } = render(view());
        click('Bo');
        click('Photos from this game 1');
        rerender(view({ ...session, players: session.players.slice(0, 1) }));
        expect(screen.getByRole('button', { name: 'Fill scores automatically' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Ava' })).toHaveAttribute('aria-pressed', 'false');
        click('Ava');
        expect(screen.getByRole('button', { name: 'Fill scores automatically' })).toBeEnabled();
    });

    it('limits a participant to claimed players and rejects a late result after changing claims', async () => {
        let finish!: () => void;
        vi.mocked(readPhoto).mockImplementation((_url, plan) => new Promise(resolve => { finish = () => resolve(result(plan)); }));
        const { rerender } = render(view(session, createPlayerSessionCapabilities('Ava')));
        expect(screen.queryByText('Everyone')).toBeNull();
        expect(screen.queryByText('Bo')).toBeNull();
        start();
        rerender(view(session, createPlayerSessionCapabilities('Bo')));
        await act(async () => finish());
        expect(onApply).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('does not overwrite scores that arrived during recognition', async () => {
        let finish!: () => void;
        vi.mocked(readPhoto).mockImplementation((_url, plan) => new Promise(resolve => { finish = () => resolve(result(plan)); }));
        const { rerender } = render(view());
        start();
        const changed = { ...session.players[0], scores: { coins: { parts: [8] } } };
        rerender(view({ ...session, players: [changed, session.players[1]] }));
        await act(async () => finish());
        expect(onApply).not.toHaveBeenCalled();
        expect(screen.getByRole('alert')).toHaveTextContent('changed');
    });

    it('cancels outstanding work on close, including a response already in flight', async () => {
        let finish!: () => void;
        vi.mocked(readPhoto).mockImplementation((_url, plan) => new Promise(resolve => { finish = () => resolve(result(plan)); }));
        render(view());
        start();
        click('Close');
        expect(vi.mocked(readPhoto).mock.calls[0][4].aborted).toBe(true);
        await act(async () => finish());
        expect(onApply).not.toHaveBeenCalled();
    });
});
