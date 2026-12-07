import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import type { ScoreColumn } from '../../../types';
import EditorTabBasic from './EditorTabBasic';

beforeEach(() => localStorage.setItem('app_language', 'en'));

const renderTab = (column: ScoreColumn) => {
    const onChange = vi.fn();
    render(<LanguageProvider>
        <EditorTabBasic column={column} onChange={onChange} cachedSumPartsInputType="keypad" onUpdateCachedSumPartsInputType={() => undefined} />
    </LanguageProvider>);
    return onChange;
};

const coins: ScoreColumn = { id: 'c', name: 'Coins', formula: 'a1×c1', constants: { c1: 2 }, unit: 'coins', inputType: 'keypad', isScoring: true };

it('turns "5 coins -> 2 pts" into the grouped formula once the count is entered', () => {
    const onChange = renderTab(coins);
    const per = screen.getByRole('textbox', { name: 'Input' });
    fireEvent.change(per, { target: { value: '5' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(per);
    expect(onChange).toHaveBeenLastCalledWith({ constants: { c1: 2, c2: 5 }, formula: '[a1/c2]×c1' });
});

it('goes back to a plain multiplier at 1 and explains the leftover rule above 1', () => {
    const onChange = renderTab({ ...coins, formula: '[a1/c2]×c1', constants: { c1: 2, c2: 5 } });
    expect(screen.getByText('Anything short of 5 coins scores nothing.')).toBeInTheDocument();
    const per = screen.getByRole('textbox', { name: 'Input' });
    fireEvent.change(per, { target: { value: '1' } });
    fireEvent.blur(per);
    expect(onChange).toHaveBeenLastCalledWith({ constants: { c1: 2 }, formula: 'a1×c1' });
});
