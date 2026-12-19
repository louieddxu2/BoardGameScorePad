export function isSumPartsFormula(formula: string | null | undefined): boolean {
    return (formula || '').includes('+next');
}

/** The entered amount is the result: no multiplier, lookup or grouping in between. */
export function isPlainAmount(column: { formula?: string; constants?: { c1?: number } }): boolean {
    return column.formula === 'a1' || (column.formula === 'a1×c1' && Number(column.constants?.c1 ?? 1) === 1);
}

/** Matches both standalone products and products within a sum of parts. */
export function hasSecondFactor(formula: string): boolean {
    return formula.includes('×a2');
}

/** The standard formula for "every c2 counts as c1 points", such as 5 coins for 2 points. */
export const PER_COUNT_FORMULA = '[a1/c2]×c1';

/** How many of the unit make one step; 1 unless the formula counts in groups. */
export function getPerCount(column: { formula?: string; constants?: { c2?: number } }): number {
    if (!(column.formula || '').includes('[a1/c2]')) return 1;
    const per = Number(column.constants?.c2);
    return Number.isFinite(per) && per > 0 ? per : 1;
}

/**
 * Whole steps of size `per` in `value`, tolerant of floating-point error so that 3.3 in steps of
 * 1.1 counts 3 steps. Rounds toward zero by default, or down when `floor` is set.
 */
export function countSteps(value: number, per: number, floor = false): number {
    const q = value / per;
    const nearest = Math.round(q);
    if (Math.abs(q - nearest) < 1e-9) return nearest;
    return floor ? Math.floor(q) : Math.trunc(q);
}

/**
 * Points for one entered amount under the standard rate: the amount times c1, or, when counted in
 * groups, the whole groups of c2 times c1 (a part group scores nothing).
 */
export function applyStandardRate(column: { formula?: string; constants?: { c1?: number; c2?: number } }, value: number): number {
    const points = Number(column.constants?.c1 ?? 1);
    const per = getPerCount(column);
    return per !== 1 ? countSteps(value, per) * points : value * points;
}
