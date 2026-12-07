import { List, ListChecks, Sparkles } from 'lucide-react';
import type { ScoreColumn } from '../../../types';

/**
 * The icon under an item name for items scored by picking or by formula rather than by typing a
 * number: a list for choices (with ticks when several can be picked), a sparkle for auto scoring.
 */
export function getScoringKindIcon(column: ScoreColumn, size = 11) {
    if (column.isAuto) return <Sparkles size={size} aria-hidden="true" className="shrink-0 text-brand-secondary" />;
    if (column.inputType === 'clicker' && !column.formula.includes('+next')) {
        const Icon = column.isMultiSelect ? ListChecks : List;
        return <Icon size={size} aria-hidden="true" className="shrink-0" />;
    }
    return null;
}
