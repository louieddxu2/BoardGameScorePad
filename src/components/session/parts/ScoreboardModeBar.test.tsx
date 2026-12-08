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
    render(<LanguageProvider><ScoreboardModeBar options={options} selected={selected} readOnly={false} showAll={false}
        onToggleShowAll={vi.fn()} onSelect={onSelect} onSelectGroup={onSelectGroup} /></LanguageProvider>);
    return { onSelect, onSelectGroup };
};

it('shows a group of alternatives as one chip that opens a menu of its modules', () => {
    const { onSelectGroup } = renderBar(['bearA']);
    const chips = screen.getAllByRole('button').map(button => button.textContent);
    expect(chips).toEqual(['Base', 'Bear A', 'Harbor', 'Fox', 'All']);
    fireEvent.click(screen.getByRole('button', { name: 'Bear A' }));
    expect(screen.queryByText('None')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bear B' }));
    expect(onSelectGroup).toHaveBeenCalledWith('Bear', 'bearB');
    expect(screen.queryByRole('button', { name: 'Bear B' })).toBeNull();
});

it('names the group beside a short module name and offers None for an optional group', () => {
    const { onSelectGroup } = renderBar(['bearA', 'foxA']);
    fireEvent.click(screen.getByRole('button', { name: 'Fox: A' }));
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(onSelectGroup).toHaveBeenCalledWith('Fox', '');
});
