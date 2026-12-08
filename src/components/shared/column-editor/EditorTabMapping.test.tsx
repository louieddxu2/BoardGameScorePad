import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import type { ScoreColumn } from '../../../types';
import EditorTabMapping from './EditorTabMapping';

beforeEach(() => { localStorage.clear(); localStorage.setItem('app_language', 'en'); });

const column = (f1?: ScoreColumn['f1']) => ({ id: 'c', name: 'Coins', formula: 'f1(a1)', inputType: 'keypad', isScoring: true, unit: 'coins', f1 } as ScoreColumn);

it('starts an empty lookup with its first row, 0 and up scoring 0', () => {
    const onChange = vi.fn();
    render(<LanguageProvider><EditorTabMapping column={column()} onChange={onChange} /></LanguageProvider>);
    expect(onChange).toHaveBeenCalledWith({ f1: [{ min: 0, score: 0, isLinear: false }] });
});

it('leaves an existing lookup as it is', () => {
    const onChange = vi.fn();
    render(<LanguageProvider><EditorTabMapping column={column([{ min: 1, score: 2 }])} onChange={onChange} /></LanguageProvider>);
    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ f1: expect.anything() }));
});

it('lets the first row step up and starts it at 1', () => {
    const onChange = vi.fn();
    render(<LanguageProvider><EditorTabMapping column={column([{ min: 0, score: 0, isLinear: false }])} onChange={onChange} /></LanguageProvider>);
    fireEvent.click(screen.getByTitle('Mode: Fixed Score'));
    expect(onChange).toHaveBeenLastCalledWith({ f1: [{ min: 1, score: 0, isLinear: true, unit: 1, unitScore: 1 }] });
});

it('keeps a stepped first row at 1 and puts it back to 0 when switched back', () => {
    const onChange = vi.fn();
    render(<LanguageProvider><EditorTabMapping column={column([{ min: 1, score: 0, isLinear: true, unit: 5, unitScore: 1 }])} onChange={onChange} /></LanguageProvider>);
    expect(screen.getAllByDisplayValue('1')[0]).toHaveAttribute('readonly');
    fireEvent.click(screen.getByTitle('Mode: Linear (Per A add B)'));
    expect(onChange).toHaveBeenLastCalledWith({ f1: [{ min: 0, score: 0, isLinear: false }] });
});

it('starts the new first row at 1 when deleting the first row leaves a stepped row first', () => {
    const onChange = vi.fn();
    const { container } = render(<LanguageProvider><EditorTabMapping column={column([
        { min: 0, max: 'next', score: 0, isLinear: false }, { min: 6, score: 0, isLinear: true, unit: 2, unitScore: 1 },
    ])} onChange={onChange} /></LanguageProvider>);
    fireEvent.click(container.querySelector('.lucide-trash2, .lucide-trash-2')!.closest('button')!);
    expect(onChange).toHaveBeenLastCalledWith({ f1: [{ min: 1, score: 0, isLinear: true, unit: 2, unitScore: 1 }] });
});
