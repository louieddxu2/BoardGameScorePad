import type { MappingRule } from '../types';

/** A lookup table that works out to "every `per` gives `points`". */
export interface LookupRate {
    per: number;
    points: number;
}

const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * Recognises the way a "points per n" rule is entered as a lookup table: 0 -> 0, then a stepped
 * row from 1 that adds m for every n. Anything else returns undefined.
 */
export function getLookupRate(rules: readonly MappingRule[] | undefined): LookupRate | undefined {
    if (rules?.length !== 2) return undefined;
    const [first, step] = rules;
    if (first.min !== 0 || first.isLinear || first.score !== 0) return undefined;
    if (first.max !== 'next' && first.max !== 0) return undefined;
    if (!step.isLinear || step.min !== 1 || (step.max !== undefined && step.max !== 'next')) return undefined;
    const per = num(step.unit) ?? 1;
    const points = num(step.unitScore) ?? num(step.score);
    return per >= 1 && points ? { per, points } : undefined;
}
