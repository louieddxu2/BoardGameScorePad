import { render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import type { ScoreColumn } from '../../../types';
import EditorTabMapping from './EditorTabMapping';

beforeEach(() => localStorage.clear());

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
