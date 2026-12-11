import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n';
import type { GameTemplate } from '../../types';
import GameSettingsEditor from './GameSettingsEditor';

vi.mock('../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('../../db', () => ({ db: { bggGames: { bulkGet: async (ids: string[]) => ids.map(id => id === '5678' ? { id, name: 'Harbor Expansion' } : undefined) } } }));

beforeEach(() => localStorage.setItem('app_language', 'en'));

it('stores each module’s BGG expansion IDs from the game settings, dropping what is not a number', async () => {
    const template: GameTemplate = {
        id: 'board', name: 'Board', createdAt: 1, columns: [],
        scoreboardModes: { options: [{ id: 'harbor', name: 'Harbor', inBase: true }, { id: 'variant', name: 'Variant', bggIds: ['99'] }], columns: [] },
    };
    const onSave = vi.fn();
    render(<LanguageProvider><GameSettingsEditor isOpen template={template} onSave={onSave} onClose={vi.fn()} /></LanguageProvider>);
    fireEvent.change(screen.getByLabelText('Harbor BGG ID'), { target: { value: '5678, 0012 x' } });
    expect(await screen.findByText('Harbor Expansion')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Variant BGG ID'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Settings/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].scoreboardModes.options).toEqual([
        { id: 'harbor', name: 'Harbor', inBase: true, bggIds: ['5678', '12'] },
        { id: 'variant', name: 'Variant' },
    ]);
});

it('stores only BGG IDs for modules and keeps their groups as they are', async () => {
    const template: GameTemplate = {
        id: 'board', name: 'Board', createdAt: 1, columns: [],
        scoreboardModes: { options: [{ id: 'a', name: 'Bear A', group: 'Bear', groupPick: 2, groupOptional: true }, { id: 'x', name: 'Other' }], columns: [] },
    };
    const onSave = vi.fn();
    render(<LanguageProvider><GameSettingsEditor isOpen template={template} onSave={onSave} onClose={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByLabelText(/Group/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Other BGG ID'), { target: { value: '385318' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Settings/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].scoreboardModes.options).toEqual([
        { id: 'a', name: 'Bear A', group: 'Bear', groupPick: 2, groupOptional: true },
        { id: 'x', name: 'Other', bggIds: ['385318'] },
    ]);
});
