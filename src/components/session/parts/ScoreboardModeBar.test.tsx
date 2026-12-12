import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import ScoreboardModeBar from './ScoreboardModeBar';

beforeEach(() => localStorage.setItem('app_language', 'en'));

const options = [
    { id: 'bearA', name: 'Bear A', group: 'Bear' },
    { id: 'harbor', name: 'Harbor' },
    { id: 'bearB', name: 'Bear B', group: 'Bear' },
    { id: 'foxA', name: 'A', group: 'Fox', groupOptional: true },
];

const renderBar = (selected: string[]) => {
    const onSelect = vi.fn();
    const onSelectGroup = vi.fn();
    render(<LanguageProvider><ScoreboardModeBar options={options} selected={selected} readOnly={false}
        onSelect={onSelect} onSelectGroup={onSelectGroup} /></LanguageProvider>);
    return { onSelect, onSelectGroup };
};

it('shows a group of alternatives as one chip that opens a menu of its modules', () => {
    const { onSelectGroup } = renderBar(['bearA']);
    const chips = screen.getAllByRole('button').map(button => button.textContent);
    // Modules switched on and off come first; the pick-one groups share the next line.
    expect(chips).toEqual(['Default', 'Harbor', 'Bear A', 'Fox']);
    const lines = screen.getByRole('group', { name: 'Modules for this game' }).children;
    expect([...lines].map(line => [...line.querySelectorAll('button')].map(button => button.textContent)))
        .toEqual([['Default', 'Harbor'], ['Bear A', 'Fox']]);
    fireEvent.click(screen.getByRole('button', { name: 'Bear A' }));
    expect(screen.queryByText('None')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bear B' }));
    expect(onSelectGroup).toHaveBeenCalledWith('Bear', 'bearA', 'bearB');
    expect(screen.queryByRole('button', { name: 'Bear B' })).toBeNull();
});

it('names the group beside a short module name and offers None for an optional group', () => {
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

it('offers the base item of the same name first when an optional group replaces it', () => {
    const cards = [
        { id: 'bearA', name: 'Bear A', group: 'Bear', groupOptional: true },
        { id: 'bearB', name: 'Bear B', group: 'Bear', groupOptional: true },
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
