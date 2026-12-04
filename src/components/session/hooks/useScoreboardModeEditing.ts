import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { GameTemplate, ScoreboardMode, ScoreColumn } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import type { ColumnModeAssignment } from '../../shared/column-editor/ColumnModePicker';

const withModes = (template: GameTemplate, options: ScoreboardMode[], columns: NonNullable<GameTemplate['scoreboardModes']>['columns']): GameTemplate => ({
    ...template,
    scoreboardModes: columns.length || options.length ? { options, columns } : undefined,
});

/**
 * Stores an edited row under the chosen expansions (or the base game). Always succeeds: a layout
 * no single rule can decide still plays (the item takes points directly) and the editor flags it.
 */
export function saveModeColumn(
    template: GameTemplate,
    source: ScoreColumn,
    updates: Partial<ScoreColumn>,
    assignment: ColumnModeAssignment,
): GameTemplate {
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
        baseColumns = inBase ? baseColumns.map(item => item.id === source.id ? column : item) : [...baseColumns, column];
    }
    return withModes({ ...template, columns: baseColumns }, assignment.options, conditional);
}

/** Saves the expansion list itself (added, renamed or regrouped), keeping every row. */
export function saveModeOptions(template: GameTemplate, options: ScoreboardMode[]): GameTemplate {
    return withModes(template, options, template.scoreboardModes?.columns ?? []);
}

/** Rows that apply only with this expansion among others; used to tell the user what a removal touches. */
export function countModeRows(template: GameTemplate, modeId: string): number {
    return template.scoreboardModes?.columns.filter(entry => entry.requiredModeIds.includes(modeId)).length ?? 0;
}

/**
 * Removes an expansion. Its rows are either removed with it or kept without that condition:
 * a row that needed only this expansion returns to the base game.
 */
export function deleteModeOption(template: GameTemplate, modeId: string, keepRows: boolean): GameTemplate {
    const config = template.scoreboardModes;
    if (!config) return template;
    const options = config.options.filter(option => option.id !== modeId);
    const moved: ScoreColumn[] = [];
    const columns = config.columns.flatMap(entry => {
        if (!entry.requiredModeIds.includes(modeId)) return [entry];
        if (!keepRows) return [];
        const requiredModeIds = entry.requiredModeIds.filter(id => id !== modeId);
        if (requiredModeIds.length) return [{ ...entry, requiredModeIds }];
        moved.push(entry.column);
        return [];
    });
    return withModes({ ...template, columns: [...template.columns, ...moved] }, options, columns);
}

const sameSet = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length && left.every(id => right.includes(id));

export function useScoreboardModeEditing(template: GameTemplate) {
    const t = useScoreboardModesTranslation();
    return {
        /** What saving this row under the chosen expansions means, and any problem it leaves. */
        describe(name: string, assignment: ColumnModeAssignment, columnId?: string) {
            const entries = template.scoreboardModes?.columns.filter(entry => entry.column.id !== columnId) ?? [];
            const baseRows = template.columns.filter(column => column.name === name && column.id !== columnId);
            const asBase = !assignment.requiredModeIds.length;
            const replaced = !asBase || entries.some(entry => entry.column.name === name);
            if (replaced && baseRows.length + (asBase ? 1 : 0) > 1) return { message: t('conflict', { name }), warning: true };
            if (asBase) return undefined;
            if (entries.some(entry => entry.column.name === name && sameSet(entry.requiredModeIds, assignment.requiredModeIds))) {
                return { message: t('sameRule', { name }), warning: true };
            }
            const inherited = entries.some(entry =>
                entry.column.name === name &&
                entry.requiredModeIds.length < assignment.requiredModeIds.length &&
                entry.requiredModeIds.every(id => assignment.requiredModeIds.includes(id)));
            return { message: baseRows.length || inherited ? t('replace', { name }) : t('add') };
        },
        error: t,
    };
}
