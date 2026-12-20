import { describe, expect, it } from 'vitest';
import { getLookupRate } from './lookupSummary';

describe('getLookupRate', () => {
    it('reads 0 -> 0 followed by a stepped row from 1 as a rate', () => {
        expect(getLookupRate([
            { min: 0, max: 'next', score: 0 },
            { min: 1, isLinear: true, unit: 3, unitScore: 2, score: 0 },
        ])).toEqual({ per: 3, points: 2 });
    });

    it('reads a single stepped row from 1 the same way', () => {
        expect(getLookupRate([{ min: 1, isLinear: true, unit: 5, unitScore: 1, score: 0 }])).toEqual({ per: 5, points: 1 });
    });

    it('reads a rate that ends in a fixed score, and marks it as capped', () => {
        const step = { min: 1, max: 'next' as const, isLinear: true, unit: 3, unitScore: 1, score: 0 };
        const cap = { min: 60, max: 'next' as const, score: 20 };
        expect(getLookupRate([step, cap])).toEqual({ per: 3, points: 1, capped: true });
        expect(getLookupRate([{ min: 0, max: 'next', score: 0 }, step, cap])).toEqual({ per: 3, points: 1, capped: true });
        expect(getLookupRate([step, cap, { min: 90, score: 30 }])).toBeUndefined();
        expect(getLookupRate([step, { ...step, min: 60 }])).toBeUndefined();
    });

    it('leaves other tables alone', () => {
        expect(getLookupRate([{ min: 0, score: 0 }])).toBeUndefined();
        expect(getLookupRate([{ min: 0, isLinear: true, unit: 5, unitScore: 1, score: 0 }])).toBeUndefined();
        expect(getLookupRate([{ min: 0, max: 'next', score: 0 }, { min: 5, score: 1 }])).toBeUndefined();
        expect(getLookupRate([{ min: 0, max: 'next', score: 1 }, { min: 1, isLinear: true, unit: 5, unitScore: 1, score: 0 }])).toBeUndefined();
    });
});
