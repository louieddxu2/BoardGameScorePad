import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import { ToastProvider } from '../../../hooks/useToast';
import type { GameSession, GameTemplate, ScoreColumn } from '../../../types';
import { useSessionEvents } from './useSessionEvents';
import { useSessionState } from './useSessionState';

const item = (id: string, name: string): ScoreColumn => ({ id, name, formula: 'a1', inputType: 'keypad', isScoring: true });
const coins = item('coins', 'Coins');
const harborCoins = item('harbor-coins', 'Coins');
const boats = item('boats', 'Boats');
const template: GameTemplate = {
    id: 'modules', name: 'Modules', createdAt: 1, columns: [coins],
    scoreboardModes: {
        options: [{ id: 'harbor', name: 'Harbor' }, { id: 'dragon', name: 'Dragon' }],
        columns: [{ requiredModeIds: ['harbor'], column: harborCoins }, { requiredModeIds: ['harbor'], column: boats }],
    },
};
const session: GameSession = { id: 'play', templateId: template.id, name: template.name, startTime: 1, status: 'active', players: [] };

const setup = (board: GameTemplate, editing: ScoreColumn) => {
    const onUpdateTemplate = vi.fn(async (next: GameTemplate) => ({ template: next, session }));
    const onModesAssigned = vi.fn(async () => undefined);
    const props = {
        session, template: board, savedPlayers: [], onUpdateSession: () => undefined, onUpdateTemplate, onModesAssigned,
        onUpdateSavedPlayer: () => undefined, onExit: () => undefined, onResetScores: () => undefined,
    };
    const { result } = renderHook(() => {
        const state = useSessionState(props);
        return { state, events: useSessionEvents(props, state) };
    }, { wrapper: ({ children }: { children: React.ReactNode }) => <LanguageProvider><ToastProvider>{children}</ToastProvider></LanguageProvider> });
    act(() => result.current.state.setUiState(previous => ({ ...previous, editingColumn: editing })));
    return { result, onUpdateTemplate, onModesAssigned };
};

describe('saving an item with the module list edited beside it', () => {
    it('stores module edits together with a base item, in one save', async () => {
        const { result, onUpdateTemplate } = setup(template, coins);
        const options = [{ id: 'harbor', name: 'Port' }, { id: 'dragon', name: 'Dragon' }, { id: 'new', name: 'New' }];
        await act(() => result.current.events.handleSaveColumn({ name: 'Gold' }, { options, requiredModeIds: [] }));
        expect(onUpdateTemplate).toHaveBeenCalledOnce();
        const saved = onUpdateTemplate.mock.calls[0][0];
        expect(saved.columns.map(column => column.name)).toEqual(['Gold']);
        expect(saved.scoreboardModes!.options).toEqual(options);
        // The module item that replaces the base item keeps replacing it.
        expect(saved.scoreboardModes!.columns.map(entry => entry.column.name)).toEqual(['Gold', 'Boats']);
        expect(result.current.state.uiState.editingColumn).toBeNull();
    });

    it('preserves another row requiring both modules when saving a single-button group', async () => {
        const options = template.scoreboardModes!.options.map(option => ({ ...option, group: 'Sea' }));
        const combined = { requiredModeIds: ['harbor', 'dragon'], column: boats };
        const board = { ...template, scoreboardModes: { options, columns: [combined] } };
        const { result, onUpdateTemplate } = setup(board, coins);
        await act(() => result.current.events.handleSaveColumn({}, { options, requiredModeIds: [] }));
        const saved = onUpdateTemplate.mock.calls[0][0].scoreboardModes!;
        expect(saved.columns).toEqual([combined]);
        expect(saved.options.map(option => option.groupPick)).toEqual([2, 2]);
    });

    it('keeps both the edited item and the other rows after deleting a module', async () => {
        const { result, onUpdateTemplate } = setup(template, boats);
        await act(() => result.current.events.handleSaveColumn({}, { options: [{ id: 'dragon', name: 'Dragon' }], requiredModeIds: [] }));
        const saved = onUpdateTemplate.mock.calls[0][0];
        expect(saved.columns.map(column => column.id)).toEqual(['coins', 'harbor-coins', 'boats']);
        expect(saved.columns[1].name).toBe('Coins (Harbor)');
        expect(saved.scoreboardModes!.columns).toEqual([]);
    });

    it('relaxes joint requirements across consecutive saves without changing the item IDs', async () => {
        const joint = { requiredModeIds: ['harbor', 'dragon'], column: boats };
        const board = { ...template, scoreboardModes: { ...template.scoreboardModes!, columns: [joint] } };
        const first = setup(board, coins);
        const options = [{ id: 'dragon', name: 'Dragon' }];
        await act(() => first.result.current.events.handleSaveColumn({}, { options, requiredModeIds: [] }));
        const next = first.onUpdateTemplate.mock.calls[0][0];
        expect(next.scoreboardModes!.columns).toEqual([{ requiredModeIds: ['dragon'], column: boats }]);
        const second = setup(next, coins);
        await act(() => second.result.current.events.handleSaveColumn({}, { options: [], requiredModeIds: [] }));
        const plain = second.onUpdateTemplate.mock.calls[0][0];
        expect(plain.scoreboardModes).toBeUndefined();
        expect(plain.columns).toEqual([coins, boats]);
    });

    it('stores the first module of a board and hands the saved board on, so the module can be turned on', async () => {
        const plain: GameTemplate = { ...template, scoreboardModes: undefined };
        const { result, onUpdateTemplate, onModesAssigned } = setup(plain, coins);
        await act(() => result.current.events.handleSaveColumn({}, { options: [{ id: 'new', name: 'New' }], requiredModeIds: ['new'] }));
        const saved = onUpdateTemplate.mock.calls[0][0];
        expect(saved.scoreboardModes!.options).toEqual([{ id: 'new', name: 'New' }]);
        expect(onModesAssigned).toHaveBeenCalledWith(['new'], { template: saved, session });
    });

    it('keeps the editor open when the save fails', async () => {
        const { result, onUpdateTemplate } = setup(template, coins);
        onUpdateTemplate.mockRejectedValueOnce(new Error('full'));
        await act(() => result.current.events.handleSaveColumn({}, { options: [], requiredModeIds: [] }));
        expect(result.current.state.uiState.editingColumn).not.toBeNull();
    });
});
