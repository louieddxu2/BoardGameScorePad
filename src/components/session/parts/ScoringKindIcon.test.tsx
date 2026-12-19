import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { ScoreColumn } from '../../../types';
import { isCompactAutoRow } from './groupScoreColumns';
import { getScoringKindIcon } from './ScoringKindIcon';

const base: ScoreColumn = { id: 'c', name: 'Item', formula: 'a1', inputType: 'keypad', isScoring: true };
const iconClass = (column: ScoreColumn) => render(<>{getScoringKindIcon(column)}</>).container.querySelector('svg')?.getAttribute('class') ?? '';

it('marks choices with a list, and several-pick choices with ticks', () => {
    expect(iconClass({ ...base, inputType: 'clicker' })).toContain('lucide-list');
    expect(iconClass({ ...base, inputType: 'clicker', isMultiSelect: true })).toContain('lucide-list-checks');
    expect(getScoringKindIcon({ ...base, isAuto: true, formula: 'x1+x2' })).toBeNull();
    expect(getScoringKindIcon(base)).toBeNull();
    expect(getScoringKindIcon({ ...base, inputType: 'clicker', formula: 'a1+next' })).toBeNull();
});

it('lowers auto rows unless they carry positioned content', () => {
    const auto = { ...base, isAuto: true, formula: 'x1+x2' };
    expect(isCompactAutoRow(auto)).toBe(true);
    expect(isCompactAutoRow(base)).toBe(false);
    expect(isCompactAutoRow({ ...auto, overlayColumns: [base] })).toBe(false);
    expect(isCompactAutoRow({ ...auto, contentLayout: { x: 0, y: 0, width: 50, height: 50 } })).toBe(false);
});
