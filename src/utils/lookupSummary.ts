import type { MappingRule } from '../types';

/** A lookup table that works out to "every `per` gives `points`", optionally capped at `max`. */
export interface LookupRate {
    per: number;
    points: number;
    max?: number;
}

const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Whether a row ends right where the next one starts (or runs on with "next"). */
const endsBefore = (rule: MappingRule, nextMin: number) =>
    rule.max === 'next' || (num(rule.max) !== undefined && (rule.max as number) === nextMin - 1);

/**
 * Recognises the usual ways a "points per n" rule is entered as a lookup table, so the score
 * sheet can say it plainly instead of only showing the unit:
 * - one stepped row from 1: every n adds m;
 * - 0 -> 0, then a stepped row from 1;
 * - fixed rows 0, n, 2n... worth 0, m, 2m..., the last open-ended (a capped rate).
 * Anything else returns undefined.
 */
export function getLookupRate(rules: readonly MappingRule[] | undefined): LookupRate | undefined {
    if (!rules?.length) return undefined;
    const last = rules[rules.length - 1];
    if (last.max !== undefined && last.max !== 'next') return undefined;

    if (last.isLinear) {
        const per = num(last.unit) ?? 1;
        const points = num(last.unitScore) ?? num(last.score);
        if (last.min !== 1 || !points || per < 1) return undefined;
        if (rules.length === 1) return { per, points };
        const [first] = rules;
        if (rules.length === 2 && first.min === 0 && !first.isLinear && first.score === 0 && endsBefore(first, 1)) {
            return { per, points };
        }
        return undefined;
    }

    if (rules.length < 3 || rules.some(rule => rule.isLinear)) return undefined;
    const per = num(rules[1].min);
    const points = num(rules[1].score);
    if (!per || per < 1 || !points) return undefined;
    const matches = rules.every((rule, index) =>
        rule.min === index * per && rule.score === index * points &&
        (index === rules.length - 1 || endsBefore(rule, (index + 1) * per)));
    return matches ? { per, points, max: (rules.length - 1) * points } : undefined;
}
