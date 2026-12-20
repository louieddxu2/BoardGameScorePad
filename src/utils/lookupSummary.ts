import type { MappingRule } from '../types';

/** A lookup table that works out to "every `per` gives `points`". */
export interface LookupRate {
    per: number;
    points: number;
    /** The table ends in a fixed score, so the rate stops there. */
    capped?: boolean;
}

const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * Recognises the ways a "points per n" rule is entered as a lookup table: a stepped row from 1
 * that adds m for every n, optionally after 0 -> 0 and optionally followed by one fixed score.
 * Anything else returns undefined.
 */
export function getLookupRate(rules: readonly MappingRule[] | undefined): LookupRate | undefined {
    if (!rules) return undefined;
    const [first] = rules;
    const startsAtZero = first?.min === 0 && !first.isLinear && first.score === 0
        && (first.max === 'next' || first.max === 0);
    const [step, cap, ...others] = startsAtZero ? rules.slice(1) : rules;
    if (!step || others.length > 0 || cap?.isLinear) return undefined;
    if (!step.isLinear || step.min !== 1 || (step.max !== undefined && step.max !== 'next')) return undefined;
    const per = num(step.unit) ?? 1;
    const points = num(step.unitScore) ?? num(step.score);
    if (per <= 0 || !points) return undefined;
    return cap ? { per, points, capped: true } : { per, points };
}
