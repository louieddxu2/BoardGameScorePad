import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { GameTemplate, ScoreboardMode, ScoreColumn } from '../../../types';
import type { ColumnModeAssignment } from '../../shared/column-editor/ColumnModePicker';
import { fitGroupButtons, groupMinimums, getRowOrder, withRowOrder } from '../../../utils/scoreboardModes';

/**
 * Builds the changed board, keeping every row in its place in the table order of the board before
 * the change, so an item moved between the base game and an expansion keeps its position.
 */
function withModes(
    previous: GameTemplate, baseColumns: ScoreColumn[], options: ScoreboardMode[],
    conditional: NonNullable<GameTemplate['scoreboardModes']>['columns'],
): GameTemplate {
    const { base, columns } = releaseRemovedModes(previous, options, baseColumns, conditional);
    return withRowOrder({
        ...previous, columns: base,
        scoreboardModes: columns.length || options.length ? {
            ...previous.scoreboardModes,
            options: fitGroupButtons(options, groupMinimums(options, columns.map(entry => entry.requiredModeIds))),
            columns,
        } : undefined,
    }, getRowOrder(previous));
}

/** Remove only the deleted conditions. Reserve unaffected names first so an
 * unlocked row cannot shadow an existing rule with the same requirements. */
function releaseRemovedModes(
    previous: GameTemplate, options: ScoreboardMode[],
    base = previous.columns, columns = previous.scoreboardModes?.columns ?? [],
) {
    const kept = new Set(options.map(option => option.id));
    const removed = new Map(previous.scoreboardModes?.options
        .filter(option => !kept.has(option.id)).map(option => [option.id, option.name]));
    if (!removed.size) return { base, columns };

    const sources = new Map<string, string[]>();
    for (const entry of previous.scoreboardModes?.columns ?? []) {
        const names = entry.requiredModeIds.filter(id => removed.has(id)).map(id => removed.get(id)!);
        if (names.length) sources.set(entry.column.id, names);
    }
    const rows = [...base.map(column => ({ column, requiredModeIds: [] as string[] })), ...columns];
    const key = (name: string, ids: string[]) => JSON.stringify([name, ...[...ids].sort()]);
    const reserved = new Set(rows.filter(row => !sources.has(row.column.id))
        .map(row => key(row.column.name, row.requiredModeIds)));
    const names = new Set(rows.map(row => row.column.name));
    const result = { base: [] as ScoreColumn[], columns: [] as typeof columns };
    for (const row of rows) {
        const requiredModeIds = row.requiredModeIds.filter(id => !removed.has(id));
        let column = row.column;
        const source = sources.get(column.id);
        if (source && reserved.has(key(column.name, requiredModeIds))) {
            const label = column.name + ' (' + source.join(' + ') + ')';
            let name = label;
            for (let i = 2; names.has(name); i++) name = label + ' ' + i;
            names.add(name);
            column = { ...column, name };
        }
        reserved.add(key(column.name, requiredModeIds));
        if (requiredModeIds.length) result.columns.push({ ...row, column, requiredModeIds });
        else result.base.push(column);
    }
    return result;
}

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
        // The item itself moves under the expansions; to keep a base version, copy it first.
        if (inBase) baseColumns = baseColumns.filter(item => item.id !== source.id);
        const replacement = { requiredModeIds: [...assignment.requiredModeIds], column };
        conditional = originalEntry
            ? existing.map(entry => entry === originalEntry ? replacement : entry)
            : [...conditional, replacement];
    } else {
        baseColumns = inBase ? baseColumns.map(item => item.id === source.id ? column : item) : [...baseColumns, column];
        conditional = renameReplacements(template, source.id, column.name, conditional);
    }
    return withModes(template, baseColumns, assignment.options, conditional);
}

/**
 * Module items replace the base item with the same name, so renaming a base item renames them
 * too and they keep replacing it. Skipped when the old name is shared by several base items:
 * no module item can tell which one it meant, and renaming one of them is how that is fixed.
 */
function renameReplacements(
    template: GameTemplate, baseId: string, name: string,
    conditional: NonNullable<GameTemplate['scoreboardModes']>['columns'],
) {
    const previous = template.columns.find(item => item.id === baseId);
    if (!previous || previous.name === name || template.columns.filter(item => item.name === previous.name).length > 1) return conditional;
    return conditional.map(entry => entry.column.name === previous.name ? { ...entry, column: { ...entry.column, name } } : entry);
}

/** Save module changes without discarding their scoring rows. */
export function saveModeOptions(template: GameTemplate, options: ScoreboardMode[]): GameTemplate {
    return withModes(template, template.columns, options, template.scoreboardModes?.columns ?? []);
}

/** Other rows than the edited one that need this expansion; used to tell the user what a removal touches. */
export function countModeRows(template: GameTemplate, modeId: string, editedId?: string): number {
    return template.scoreboardModes?.columns.filter(entry => entry.column.id !== editedId && entry.requiredModeIds.includes(modeId)).length ?? 0;
}

export interface ModeAssignmentNote {
    message: string;
    /** A problem the user should fix (shown in warning colour). */
    warning?: boolean;
    /** The plain base-game case. */
    base?: boolean;
}

const sameSet = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length && left.every(id => right.includes(id));

export function useScoreboardModeEditing(template: GameTemplate) {
    const t = useScoreboardModesTranslation();
    return {
        /**
         * One sentence on where this row shows with the chosen expansions, or the problem it leaves.
         * `base` marks the plain base-game case, which the editor shows only inside the expansion popup.
         */
        describe(name: string, assignment: ColumnModeAssignment, columnId?: string): ModeAssignmentNote {
            const remaining = releaseRemovedModes(template, assignment.options);
            const entries = remaining.columns.filter(entry => entry.column.id !== columnId);
            const baseRows = remaining.base.filter(column => column.name === name && column.id !== columnId);
            const asBase = !assignment.requiredModeIds.length;
            const replaced = !asBase || entries.some(entry => entry.column.name === name);
            if (replaced && baseRows.length + (asBase ? 1 : 0) > 1) return { message: t('conflict', { name }), warning: true };
            if (asBase) return { message: t(entries.some(entry => entry.column.name === name) ? 'baseReplaced' : 'base'), base: true };
            if (entries.some(entry => entry.column.name === name && sameSet(entry.requiredModeIds, assignment.requiredModeIds))) {
                return { message: t('sameRule', { name }), warning: true };
            }
            const inherited = entries.some(entry =>
                entry.column.name === name &&
                entry.requiredModeIds.length < assignment.requiredModeIds.length &&
                entry.requiredModeIds.every(id => assignment.requiredModeIds.includes(id)));
            const names = assignment.options
                .filter(option => assignment.requiredModeIds.includes(option.id))
                .map(option => t('quote', { name: option.name }));
            const modes = names.length > 1
                ? `${names.slice(0, -1).join(t('listSep'))}${t('listLast')}${names[names.length - 1]}`
                : names.join('');
            const several = names.length > 1;
            if (baseRows.length || inherited) return { message: t(several ? 'replaceAll' : 'replace', { name, modes }) };
            return { message: t(several ? 'addAll' : 'add', { modes }) };
        },
        error: t,
    };
}
