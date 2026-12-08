import { describe, expect, it } from 'vitest';
import type { ScoreColumn } from '../types';
import { calculateColumnScore } from './scoring';
import { applyStandardRate, countSteps, getPerCount } from './scoreColumnFormula';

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

describe('decimal steps', () => {
    it('counts whole steps despite floating-point error', () => {
        expect(countSteps(3.3, 1.1)).toBe(3);
        expect(countSteps(0.3, 0.1)).toBe(3);
        expect(countSteps(2.8, 1)).toBe(2);
        expect(countSteps(-2.5, 1)).toBe(-2);
        expect(countSteps(-2.5, 1, true)).toBe(-3);
    });

    it('lets the standard rate use a decimal step or one below 1', () => {
        expect(getPerCount(column({ c1: 1, c2: 2.5 }))).toBe(2.5);
        expect(calculateColumnScore(column({ c1: 1, c2: 2.5 }), [7.5])).toBe(3);
        expect(calculateColumnScore(column({ c1: 1, c2: 2.5 }), [7.4])).toBe(2);
        expect(calculateColumnScore(column({ c1: 2, c2: 1.1 }), [3.3])).toBe(6);
        expect(calculateColumnScore(column({ c1: 1, c2: 0.5 }), [2])).toBe(4);
        expect(getPerCount(column({ c1: 1, c2: 0 }))).toBe(1);
        expect(getPerCount(column({ c1: 1, c2: -2 }))).toBe(1);
    });

    it('lets a lookup step use a decimal size', () => {
        const track: ScoreColumn = {
            ...column({}, 'f1(a1)'),
            f1: [{ min: 1, max: undefined, score: 1, isLinear: true, unit: 1.1, unitScore: 1 }],
        };
        expect(calculateColumnScore(track, [3.3])).toBe(3);
        expect(calculateColumnScore(track, [3.2])).toBe(2);
    });
});
