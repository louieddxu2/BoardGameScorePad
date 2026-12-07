export function isSumPartsFormula(formula: string | null | undefined): boolean {
    return (formula || '').includes('+next');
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
    return Number.isFinite(per) && per >= 1 ? Math.floor(per) : 1;
}

/**
 * Points for one entered amount under the standard rate: the amount times c1, or, when counted in
 * groups, the whole groups of c2 times c1 (a part group scores nothing).
 */
export function applyStandardRate(column: { formula?: string; constants?: { c1?: number; c2?: number } }, value: number): number {
    const points = Number(column.constants?.c1 ?? 1);
    const per = getPerCount(column);
    return per > 1 ? Math.trunc(value / per) * points : value * points;
}
