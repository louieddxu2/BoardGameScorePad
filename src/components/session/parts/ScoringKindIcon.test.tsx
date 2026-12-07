import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { ScoreColumn } from '../../../types';
import { getScoringKindIcon } from './ScoringKindIcon';

const base: ScoreColumn = { id: 'c', name: 'Item', formula: 'a1', inputType: 'keypad', isScoring: true };
const iconClass = (column: ScoreColumn) => render(<>{getScoringKindIcon(column)}</>).container.querySelector('svg')?.getAttribute('class') ?? '';

it('marks choices with a list, several-pick choices with ticks, and auto items with a sparkle', () => {
    expect(iconClass({ ...base, inputType: 'clicker' })).toContain('lucide-list');
    expect(iconClass({ ...base, inputType: 'clicker', isMultiSelect: true })).toContain('lucide-list-checks');
    expect(iconClass({ ...base, isAuto: true, formula: 'x1+x2' })).toContain('lucide-sparkles');
    expect(getScoringKindIcon(base)).toBeNull();
    expect(getScoringKindIcon({ ...base, inputType: 'clicker', formula: 'a1+next' })).toBeNull();
});
