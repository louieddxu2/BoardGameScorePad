import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import ScoreboardModeBar from './ScoreboardModeBar';

beforeEach(() => localStorage.setItem('app_language', 'en'));

const options = [
    { id: 'bearA', name: 'Bear A', group: 'Bear' },
    { id: 'harbor', name: 'Harbor' },
    { id: 'bearB', name: 'Bear B', group: 'Bear' },
    { id: 'foxA', name: 'A', group: 'Fox' },
];

const renderBar = (selected: string[]) => {
    const onSelect = vi.fn();
    const onSelectGroup = vi.fn();
    render(<LanguageProvider><ScoreboardModeBar options={options} selected={selected} readOnly={false}
        onSelect={onSelect} onSelectGroup={onSelectGroup} /></LanguageProvider>);
    return { onSelect, onSelectGroup };
};

it('limits legacy button counts to playable members', () => {
    const venues = ['A', 'B'].map(id => ({ id, name: id, group: 'Venue', groupPick: 5 }));
    render(<LanguageProvider><ScoreboardModeBar options={venues} selected={['A', 'B']} readOnly={false}
        onSelect={vi.fn()} onSelectGroup={vi.fn()} /></LanguageProvider>);
    expect(screen.getByRole('group', { name: 'Venue' }).querySelectorAll('button')).toHaveLength(2);
});

it('shows a group of alternatives as one chip that opens a menu of its modules', () => {
    const { onSelectGroup } = renderBar(['bearA']);
    const chips = screen.getAllByRole('button').map(button => button.textContent);
    // Modules switched on and off come first; the pick-one groups share the next line.
    expect(chips).toEqual(['Default', 'Harbor', 'Bear A', 'Fox']);
    const lines = screen.getByRole('group', { name: 'Modules for this game' }).children;
    expect([...lines].map(line => [...line.querySelectorAll('button')].map(button => button.textContent)))
        .toEqual([['Default', 'Harbor'], ['Bear A', 'Fox']]);
    fireEvent.click(screen.getByRole('button', { name: 'Bear A' }));
    expect(screen.getByRole('button', { name: 'None' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bear B' }));
    expect(onSelectGroup).toHaveBeenCalledWith('Bear', 'bearA', 'bearB');
    expect(screen.queryByRole('button', { name: 'Bear B' })).toBeNull();
});

it('keeps a lone pick-one group on the first line, in the order of the module list', () => {
    const board = [
        { id: 'spirits', name: 'Spirits' }, { id: 'sideA', name: 'Side A', group: 'Board' },
        { id: 'solo', name: 'Solo' }, { id: 'sideB', name: 'Side B', group: 'Board' },
    ];
    render(<LanguageProvider><ScoreboardModeBar options={board} selected={['sideA']} readOnly={false}
        onSelect={vi.fn()} onSelectGroup={vi.fn()} /></LanguageProvider>);
    const lines = screen.getByRole('group', { name: 'Modules for this game' }).children;
    expect([...lines].map(line => [...line.querySelectorAll('button')].map(button => button.textContent)))
        .toEqual([['Default', 'Spirits', 'Board: Side A', 'Solo']]);
});

it('keeps the menu clear of its button when the grid moves', () => {
    renderBar(['bearA']);
    const button = screen.getByRole('button', { name: 'Bear A' });
    const rect = vi.spyOn(button, 'getBoundingClientRect');
    rect.mockReturnValue(new DOMRect(20, 100, 80, 32));
    fireEvent.click(button);
    const menu = screen.getByRole('button', { name: 'Bear B' }).parentElement!;
    expect(menu.style.top).toBe('140px');
    rect.mockReturnValue(new DOMRect(20, window.innerHeight - 70, 80, 32));
    fireEvent.scroll(button.parentElement!);
    expect(menu.style.top).toBe('');
    expect(menu.style.bottom).toBe('78px');
});

it('repositions above the button after the score grid shrinks and stops observing on close', () => {
    let reflow!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
        constructor(callback: () => void) { reflow = callback; }
        observe() {}
        disconnect = disconnect;
    });
    try {
        renderBar(['bearA']);
        const button = screen.getByRole('button', { name: 'Bear A' });
        button.closest('[role="group"]')!.parentElement!.id = 'live-grid-container';
        const rect = vi.spyOn(button, 'getBoundingClientRect');
        rect.mockReturnValue(new DOMRect(20, window.innerHeight - 60, 80, 32));
        fireEvent.click(button);
        const choice = screen.getByRole('button', { name: 'Bear B' });
        rect.mockReturnValue(new DOMRect(20, window.innerHeight - 130, 80, 32));
        act(() => reflow());
        expect(choice.parentElement!.style.bottom).toBe('138px');
        fireEvent.click(choice);
        expect(disconnect).toHaveBeenCalled();
    } finally {
        vi.unstubAllGlobals();
    }
});

it('names the group beside a short module name and offers None for a group', () => {
    const { onSelectGroup } = renderBar(['bearA', 'foxA']);
    fireEvent.click(screen.getByRole('button', { name: 'Fox: A' }));
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(onSelectGroup).toHaveBeenCalledWith('Fox', 'foxA', '');
});

it('shows one button per place of a several-member group, in item order, offering only the free modules', () => {
    const venues = [
        { id: 'bistro', name: 'Bistro', group: 'Venue', groupPick: 3 },
        { id: 'festival', name: 'Festival', group: 'Venue', groupPick: 3 },
        { id: 'banca', name: 'Banca', group: 'Venue', groupPick: 3 },
        { id: 'regioni', name: 'Regioni', group: 'Venue', groupPick: 3 },
    ];
    const onSelectGroup = vi.fn();
    render(<LanguageProvider><ScoreboardModeBar options={venues} selected={['bistro', 'banca']} readOnly={false}
        itemRanks={new Map([['banca', 0], ['bistro', 5]])}
        onSelect={vi.fn()} onSelectGroup={onSelectGroup} /></LanguageProvider>);
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Default', 'Banca', 'Bistro', 'Venue']);
    // The several-pick group sits on a line of its own, headed by its name.
    expect(screen.getByRole('group', { name: 'Venue' }).querySelectorAll('button')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Venue: Bistro' }));
    expect(screen.queryByRole('button', { name: 'Banca' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Regioni' }));
    expect(onSelectGroup).toHaveBeenCalledWith('Venue', 'bistro', 'regioni');
    fireEvent.click(screen.getByRole('button', { name: 'Venue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Festival' }));
    expect(onSelectGroup).toHaveBeenLastCalledWith('Venue', '', 'festival');
});

it('offers the base item of the same name first when a group replaces it', () => {
    const cards = [
        { id: 'bearA', name: 'Bear A', group: 'Bear' },
        { id: 'bearB', name: 'Bear B', group: 'Bear' },
    ];
    const onSelectGroup = vi.fn();
    render(<LanguageProvider><ScoreboardModeBar options={cards} selected={['bearA']} readOnly={false} baseRowNames={new Set(['Bear'])}
        onSelect={vi.fn()} onSelectGroup={onSelectGroup} /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Bear A' }));
    const menu = screen.getAllByRole('button').map(button => button.textContent).slice(-3);
    expect(menu).toEqual(['Bear', 'Bear A', 'Bear B']);
    expect(screen.queryByRole('button', { name: 'None' })).toBeNull();
    const plain = screen.getAllByRole('button', { name: 'Bear' });
    fireEvent.click(plain[plain.length - 1]);
    expect(onSelectGroup).toHaveBeenCalledWith('Bear', 'bearA', '');
});
