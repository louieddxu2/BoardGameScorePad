import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { GameTemplate, ScoreColumn } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import { findAmbiguousReplacement, resolveScoreboardModes } from '../../../utils/scoreboardModes';
import type { ColumnModeAssignment } from '../../shared/column-editor/ColumnModePicker';

export function saveModeColumn(
    template: GameTemplate,
    source: ScoreColumn,
    updates: Partial<ScoreColumn>,
    assignment: ColumnModeAssignment,
) {
    const existing = template.scoreboardModes?.columns ?? [];
    const originalEntry = existing.find(entry => entry.column.id === source.id);
    const inBase = template.columns.some(column => column.id === source.id);
    const column = { ...source, ...updates };
    if (column.name !== column.copySource?.generatedName || assignment.requiredModeIds.length) delete column.copySource;
    let baseColumns = template.columns;
    let conditional = existing.filter(entry => entry.column.id !== source.id);
    if (assignment.requiredModeIds.length) {
        if (inBase && source.copySource) baseColumns = baseColumns.filter(item => item.id !== source.id);
        else if (inBase) column.id = generateId();
        const replacement = { requiredModeIds: [...assignment.requiredModeIds], column };
        conditional = originalEntry
            ? existing.map(entry => entry === originalEntry ? replacement : entry)
            : [...conditional, replacement];
    } else {
        if (originalEntry && baseColumns.some(item => item.name === column.name)) {
            return { error: 'originalConflict' as const, name: column.name };
        }
        baseColumns = inBase ? baseColumns.map(item => item.id === source.id ? column : item) : [...baseColumns, column];
    }
    const next = {
        ...template, columns: baseColumns,
        scoreboardModes: conditional.length || assignment.options.length
            ? { options: assignment.options, columns: conditional }
            : undefined,
    };
    const ambiguous = findAmbiguousReplacement(next);
    if (ambiguous !== undefined) return { error: 'conflict' as const, name: ambiguous };
    // A rule that ties with another for exactly its own expansions could never apply.
    const tie = resolveScoreboardModes(next, assignment.requiredModeIds).directInputs[0];
    return tie === undefined ? { template: next } : { error: 'sameRule' as const, name: tie };
}

export function useScoreboardModeEditing(template: GameTemplate) {
    const t = useScoreboardModesTranslation();
    return {
        describe(name: string, assignment: ColumnModeAssignment) {
            if (!assignment.requiredModeIds.length) return undefined;
            const matching = template.columns.filter(column => column.name === name);
            if (matching.length > 1) return t('conflict', { name });
            const inherited = template.scoreboardModes?.columns.some(entry =>
                entry.column.name === name &&
                entry.requiredModeIds.length < assignment.requiredModeIds.length &&
                entry.requiredModeIds.every(id => assignment.requiredModeIds.includes(id)));
            return matching.length || inherited ? t('replace', { name }) : t('add');
        },
        error: t,
    };
}
