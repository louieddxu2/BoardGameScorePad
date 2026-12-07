import { describe, expect, it } from 'vitest';
import type { ScoreColumn } from '../types';
import { calculateColumnScore } from './scoring';
import { applyStandardRate, getPerCount } from './scoreColumnFormula';

const column = (constants: ScoreColumn['constants'], formula = '[a1/c2]×c1'): ScoreColumn =>
    ({ id: 'coins', name: 'Coins', formula, constants, inputType: 'keypad', isScoring: true });

describe('counting in groups', () => {
    it('scores whole groups only, with no decimals', () => {
        const fivesForTwo = column({ c1: 2, c2: 5 });
        expect(calculateColumnScore(fivesForTwo, [4])).toBe(0);
        expect(calculateColumnScore(fivesForTwo, [9])).toBe(2);
        expect(calculateColumnScore(fivesForTwo, [10])).toBe(4);
        expect(calculateColumnScore(column({ c1: 1, c2: 3 }), [9])).toBe(3);
    });

    it('treats a missing or other formula as plain multiplying', () => {
        expect(getPerCount(column({ c1: 2, c2: 5 }, 'a1×c1'))).toBe(1);
        expect(applyStandardRate(column({ c1: 2, c2: 5 }, 'a1×c1'), 9)).toBe(18);
        expect(getPerCount(column({ c1: 2 }))).toBe(1);
    });

    it('converts each entry on its own in a sum of parts', () => {
        expect(applyStandardRate(column({ c1: 2, c2: 5 }, '([a1/c2]×c1)+next'), 7)).toBe(2);
    });
});
