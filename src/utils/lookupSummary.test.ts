import { describe, expect, it } from 'vitest';
import { getLookupRate } from './lookupSummary';

describe('getLookupRate', () => {
    it('reads a stepped row from 1 as an open rate', () => {
        expect(getLookupRate([{ min: 1, isLinear: true, unit: 5, unitScore: 1, score: 0 }])).toEqual({ per: 5, points: 1 });
    });

    it('reads 0 -> 0 followed by a stepped row the same way', () => {
        expect(getLookupRate([
            { min: 0, max: 'next', score: 0 },
            { min: 1, isLinear: true, unit: 3, unitScore: 2, score: 0 },
        ])).toEqual({ per: 3, points: 2 });
    });

    it('reads evenly spaced fixed rows as a capped rate', () => {
        expect(getLookupRate([
            { min: 0, max: 'next', score: 0 },
            { min: 5, max: 9, score: 1 },
            { min: 10, max: 'next', score: 2 },
            { min: 15, score: 3 },
        ])).toEqual({ per: 5, points: 1, max: 3 });
    });

    it('leaves other tables alone', () => {
        expect(getLookupRate([{ min: 0, score: 0 }])).toBeUndefined();
        expect(getLookupRate([{ min: 0, max: 'next', score: 0 }, { min: 5, score: 1 }])).toBeUndefined();
        expect(getLookupRate([
            { min: 0, max: 'next', score: -1 },
            { min: 1, max: 'next', score: 1 },
            { min: 4, score: 2 },
        ])).toBeUndefined();
        // A stepped row starting at 0 counts one extra step, so it is not a plain "per n".
        expect(getLookupRate([{ min: 0, isLinear: true, unit: 5, unitScore: 1, score: 0 }])).toBeUndefined();
        // Values past a closed last row score nothing, so it is not a rate either.
        expect(getLookupRate([{ min: 0, max: 'next', score: 0 }, { min: 5, max: 9, score: 1 }, { min: 10, max: 14, score: 2 }])).toBeUndefined();
    });
});
