import type { GameTemplate, ScoreboardMode, ScoreboardModes, ScoreColumn } from '../types';
import { PER_COUNT_FORMULA } from './scoreColumnFormula';

export const EMPTY_MODE_IDS: readonly string[] = [];

const isObject = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

const isBggIdText = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value);

/** BGG IDs typed as a list ("1234, 5678" or one per line); anything that is not a number is dropped. */
export function parseBggIds(text: string): string[] {
    return [...new Set(text.split(/[^\d]+/).filter(id => id && Number(id) > 0).map(id => String(Number(id))))];
}

/**
 * The published expansions a play used: the BGG IDs of its modules, in module order. Modules
 * without IDs (variants, house rules) add none.
 */
export function getEnabledExpansionBggIds(template: GameTemplate | undefined, ids: readonly string[] = EMPTY_MODE_IDS): string[] {
    const options = getPlayableModeOptions(template?.scoreboardModes);
    const enabled = new Set(normalizeModeIds(options, ids));
    return [...new Set(options.filter(option => enabled.has(option.id)).flatMap(option => option.bggIds ?? []))];
}

export const isModeIdList = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(id => typeof id === 'string' && id.length > 0) && value.length === new Set(value).size;

export function isScoreboardModes(value: unknown, baseColumns: readonly unknown[] = []): value is ScoreboardModes {
    if (!isObject(value) || !Array.isArray(value.options) || !Array.isArray(value.columns)) return false;
    const options = value.options;
    const ids = options.map(option => option?.id);
    if (!isModeIdList(ids) || !options.every(option => typeof option.name === 'string' && option.name.length > 0 &&
        (option.inBase === undefined || typeof option.inBase === 'boolean') &&
        (option.bggIds === undefined || (Array.isArray(option.bggIds) && option.bggIds.every(isBggIdText))) &&
        (option.group === undefined || (typeof option.group === 'string' && option.group.length > 0)) &&
        (option.groupOptional === undefined || typeof option.groupOptional === 'boolean') &&
        (option.groupPick === undefined || (Number.isInteger(option.groupPick) && option.groupPick >= 1)))) return false;
    if (value.order !== undefined && !(Array.isArray(value.order) && value.order.every(id => typeof id === 'string'))) return false;
    const columnIds = new Set(baseColumns.flatMap(column => isObject(column) && typeof column.id === 'string' ? [column.id] : []));
    return value.columns.every(entry => {
        if (!isObject(entry) || !isModeIdList(entry.requiredModeIds) || !entry.requiredModeIds.length ||
            !entry.requiredModeIds.every(id => ids.includes(id))) return false;
        const column = entry.column;
        if (!isObject(column) || typeof column.id !== 'string' || !column.id || columnIds.has(column.id) ||
            typeof column.name !== 'string' || typeof column.formula !== 'string') return false;
        columnIds.add(column.id);
        return true;
    });
}

interface ModeColumnSource {
    column: ScoreColumn;
    requiredModeIds: string[];
    replaced: boolean;
    /** Several active expansions set different rules for this item, so points are entered directly. */
    direct?: boolean;
}

/** Suffix of the row used when expansions conflict; its points are kept apart from any quantity. */
export const DIRECT_INPUT_SUFFIX = '~direct';

export function getPlayableModeOptions(config: ScoreboardModes | undefined): readonly ScoreboardMode[] {
    if (!config) return [];
    const used = new Set(config.columns.flatMap(entry => entry.requiredModeIds));
    return config.options.filter(option => used.has(option.id));
}

export const sameModeSet = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length && left.every(id => right.includes(id));

/**
 * Names of the expansions a play uses, in the board's expansion order (for photos and labels);
 * empty when the play uses the base setup.
 */
export function getEnabledModeNames(template: GameTemplate | undefined, ids: readonly string[] = EMPTY_MODE_IDS): string[] {
    const options = getPlayableModeOptions(template?.scoreboardModes);
    const enabled = normalizeModeIds(options, ids);
    if (sameModeSet(enabled, getBaseModeIds(options))) return [];
    return enabled.map(id => options.find(option => option.id === id)!.name);
}

/**
 * The expansions a new play starts with: the last saved play's choice, or the base setup when
 * there is none (or none of its expansions still exist).
 */
export function getStartModeIds(config: ScoreboardModes | undefined, last?: readonly string[]): string[] {
    const options = config?.options ?? [];
    const carried = normalizeModeIds(options, last);
    if (last && (carried.length || !last.length)) return fillModeGroups(options, carried);
    return getBaseModeIds(options);
}

export function getDefinedColumns(template: GameTemplate): ScoreColumn[] {
    const config = template.scoreboardModes;
    return config?.columns.length ? [...template.columns, ...config.columns.map(entry => entry.column)] : template.columns;
}

/**
 * Every item of the board, base and modules, once each: module rows with the same name are one
 * item, and one that replaces a base item is reached through that base item. For lists such as the items an auto formula can use.
 */
export function getItemColumns(template: GameTemplate): ScoreColumn[] {
    // Module rows sharing a name are one item in play (or replace the base item with that name).
    const names = new Set(template.columns.map(column => column.name));
    const added = (template.scoreboardModes?.columns ?? []).flatMap(entry => {
        if (names.has(entry.column.name)) return [];
        names.add(entry.column.name);
        return [entry.column];
    });
    return [...template.columns, ...added];
}

/** Whether the board has any item at all, in the base game or a module. */
export const hasAnyItem = (template: Pick<GameTemplate, 'columns' | 'scoreboardModes'>) =>
    !!template.columns?.length || !!template.scoreboardModes?.columns.length;

/** Columns a play may hold input for: every defined row plus the direct-entry row each can turn into. */
export function getInputColumns(template: GameTemplate): ScoreColumn[] {
    const defined = getDefinedColumns(template);
    if (!template.scoreboardModes?.columns.length) return defined;
    return [...defined, ...defined.map(column => ({
        id: `${column.id}${DIRECT_INPUT_SUFFIX}`, name: column.name, formula: 'a1', inputType: 'keypad' as const, isScoring: true,
    }))];
}

/** The whole item table's order: the stored order, then any rows it does not list (base first). */
export function getRowOrder(template: GameTemplate): string[] {
    const ids = getDefinedColumns(template).map(column => column.id);
    const known = new Set(ids);
    const stored = (template.scoreboardModes?.order ?? []).filter(id => known.has(id));
    const listed = new Set(stored);
    return [...stored, ...ids.filter(id => !listed.has(id))];
}

const byOrder = <T>(items: T[], order: readonly string[], key: (item: T) => string): T[] => {
    const rank = new Map(order.map((id, index) => [id, index]));
    return items
        .map((item, index) => ({ item, index, at: rank.get(key(item)) ?? Number.MAX_SAFE_INTEGER }))
        .sort((left, right) => left.at - right.at || left.index - right.index)
        .map(entry => entry.item);
};

/** Stores `order` as the table order and keeps both stored lists sorted by it. */
export function withRowOrder(template: GameTemplate, order: readonly string[]): GameTemplate {
    const config = template.scoreboardModes;
    const columns = byOrder(template.columns, order, column => column.id);
    if (!config) return { ...template, columns };
    const known = new Set(getDefinedColumns(template).map(column => column.id));
    return {
        ...template, columns,
        scoreboardModes: { ...config, columns: byOrder(config.columns, order, entry => entry.column.id), order: order.filter(id => known.has(id)) },
    };
}

/**
 * Applies a drag-reorder of the rows on screen to the whole table: those rows swap among their own
 * places and hidden rows stay where they are. Each shown row is given with its table key (a
 * replacement shown in place of a base item has that item's key); when several rows share a key,
 * the row that is the key's own item decides its place.
 */
export function moveShownRows(template: GameTemplate, shown: readonly { id: string; key: string }[]): GameTemplate {
    const order = getRowOrder(template);
    const owners = new Set(shown.filter(row => row.id === row.key).map(row => row.key));
    const seen = new Set<string>();
    const shownKeys = shown.filter(row => {
        if (seen.has(row.key) || (owners.has(row.key) && row.id !== row.key)) return false;
        seen.add(row.key);
        return true;
    }).map(row => row.key);
    const placed = new Set(shownKeys);
    const queue = shownKeys.filter(id => order.includes(id));
    const next = order.map(id => placed.has(id) ? queue.shift()! : id);
    return withRowOrder(template, next);
}

/**
 * Every row of the table at once (base and all expansions), for arranging and reviewing it.
 * A replacement sits right under the base item it replaces and moves with it, as it does in play;
 * renamed so it no longer matches, it is an added row with its own place.
 */
export function resolveAllRows(template: GameTemplate, enabled: readonly string[] = EMPTY_MODE_IDS) {
    const config = template.scoreboardModes;
    const sources = new Map<string, ModeColumnSource>();
    const orderKeys = new Map<string, string>();
    /** Replacement rows, which follow their base row instead of being dragged on their own. */
    const fixedRowIds = new Set<string>();
    const order = getRowOrder(template);
    const following = new Map<string, ScoreColumn[]>();
    for (const entry of byOrder(config?.columns ?? [], order, item => item.column.id)) {
        const base = template.columns.find(column => column.name === entry.column.name);
        sources.set(entry.column.id, { column: entry.column, requiredModeIds: entry.requiredModeIds, replaced: !!base });
        if (!base) continue;
        following.set(base.id, [...(following.get(base.id) ?? []), entry.column]);
        orderKeys.set(entry.column.id, base.id);
        fixedRowIds.add(entry.column.id);
    }
    const columns = byOrder(getDefinedColumns(template), order, column => column.id)
        .filter(column => !fixedRowIds.has(column.id))
        .flatMap(column => [column, ...(following.get(column.id) ?? [])]);
    return { template: { ...template, columns }, sources, directInputs: [] as string[], enabled: [...enabled], orderKeys, fixedRowIds };
}

/**
 * The selected expansions that still exist, in the board's expansion order. A group keeps only
 * as many of its selected members as it allows, the first ones.
 */
export function normalizeModeIds(options: readonly ScoreboardMode[], ids: readonly string[] = EMPTY_MODE_IDS): string[] {
    const picks = new Map(getModeGroups(options).map(group => [group.name, group.pick]));
    const counts = new Map<string, number>();
    return options.filter(option => {
        if (!ids.includes(option.id)) return false;
        if (!option.group) return true;
        const count = counts.get(option.group) ?? 0;
        if (count >= (picks.get(option.group) ?? 1)) return false;
        counts.set(option.group, count + 1);
        return true;
    }).map(option => option.id);
}

export interface ModeGroup {
    name: string;
    members: ScoreboardMode[];
    optional: boolean;
    /** How many members a play uses. */
    pick: number;
}

const toPick = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value > 1 ? value : 1;

/** The groups of alternative modules, in the order their first member appears. */
export function getModeGroups(options: readonly ScoreboardMode[]): ModeGroup[] {
    const groups = new Map<string, ModeGroup>();
    for (const option of options) {
        if (!option.group) continue;
        const group = groups.get(option.group) ?? { name: option.group, members: [], optional: false, pick: 1 };
        group.members.push(option);
        group.optional ||= !!option.groupOptional;
        group.pick = Math.max(group.pick, toPick(option.groupPick));
        groups.set(option.group, group);
    }
    return [...groups.values()];
}

/**
 * Fills every group that needs choices up to the number it allows: its base-game members first,
 * then the others in order.
 */
export function fillModeGroups(options: readonly ScoreboardMode[], ids: readonly string[]): string[] {
    const selected = normalizeModeIds(options, ids);
    const added = getModeGroups(options).filter(group => !group.optional).flatMap(group => {
        const missing = group.pick - group.members.filter(member => selected.includes(member.id)).length;
        if (missing <= 0) return [];
        const free = group.members.filter(member => !selected.includes(member.id));
        return [...free.filter(member => member.inBase), ...free.filter(member => !member.inBase)].slice(0, missing).map(member => member.id);
    });
    return added.length ? normalizeModeIds(options, [...selected, ...added]) : selected;
}

/**
 * The base setup: the expansions marked as part of the base game (none for most boards), plus a
 * choice for every group that needs one.
 */
export function getBaseModeIds(options: readonly ScoreboardMode[]): string[] {
    return fillModeGroups(options, options.filter(option => option.inBase).map(option => option.id));
}

/**
 * Turns one expansion on or off; turning on a grouped one when its group is full replaces the
 * group's first choice. The empty id switches to the base setup.
 */
export function toggleMode(options: readonly ScoreboardMode[], ids: readonly string[], modeId: string): string[] {
    if (modeId === '') return getBaseModeIds(options);
    const current = normalizeModeIds(options, ids);
    if (current.includes(modeId)) return current.filter(id => id !== modeId);
    const group = getModeGroups(options).find(entry => entry.members.some(member => member.id === modeId));
    if (!group) return normalizeModeIds(options, [...current, modeId]);
    const chosen = current.filter(id => group.members.some(member => member.id === id));
    const dropped = new Set(chosen.slice(0, Math.max(0, chosen.length - group.pick + 1)));
    return normalizeModeIds(options, [...current.filter(id => !dropped.has(id)), modeId]);
}

/**
 * Changes one choice of a group for a play: replaces `fromId` (or fills an empty place when it is
 * empty) with `toId`; an empty `toId` clears the place when the group may be left short.
 */
export function chooseGroupMode(options: readonly ScoreboardMode[], ids: readonly string[], groupName: string, fromId: string, toId: string): string[] {
    const current = normalizeModeIds(options, ids);
    const group = getModeGroups(options).find(entry => entry.name === groupName);
    if (!group || (toId && !group.members.some(member => member.id === toId))) return current;
    if (!toId) return group.optional && fromId ? current.filter(id => id !== fromId) : current;
    if (current.includes(toId)) return current;
    const chosen = current.filter(id => group.members.some(member => member.id === id));
    const replaced = fromId && chosen.includes(fromId) ? fromId : chosen.length >= group.pick ? chosen[0] : undefined;
    return normalizeModeIds(options, [...current.filter(id => id !== replaced), toId]);
}

/**
 * Where each module's items first appear in the item table, so a group's choices can be shown in
 * the order their items are listed. Modules without items come last.
 */
export function getModeItemRanks(template: GameTemplate): ReadonlyMap<string, number> {
    const order = getRowOrder(template);
    const ranks = new Map<string, number>();
    for (const entry of template.scoreboardModes?.columns ?? []) {
        const rank = order.indexOf(entry.column.id);
        if (rank < 0) continue;
        for (const id of entry.requiredModeIds) ranks.set(id, Math.min(ranks.get(id) ?? rank, rank));
    }
    return ranks;
}

const covers = (required: readonly string[], selected: readonly string[]) => required.every(id => selected.includes(id));
const isSingleQuantity = (column: ScoreColumn) =>
    column.inputType === 'keypad' && !column.isAuto && !column.isMultiSelect &&
    (column.formula === 'a1' || column.formula === 'a1×c1' || column.formula === PER_COUNT_FORMULA || column.formula?.startsWith('f1('));

export function canShareModeInput(first: ScoreColumn, second: ScoreColumn): boolean {
    return first.name === second.name && (first.unit ?? '') === (second.unit ?? '') &&
        Boolean(first.isShared) === Boolean(second.isShared) && isSingleQuantity(first) && isSingleQuantity(second);
}

/**
 * Names an expansion replaces while the base game has several rows with them, so no expansion
 * can tell which row is meant. Play still works (the item takes points directly); the editor flags them.
 */
export function findAmbiguousReplacements(template: GameTemplate): string[] {
    const names = new Set(template.scoreboardModes?.columns.map(entry => entry.column.name) ?? []);
    return [...names].filter(name => template.columns.filter(column => column.name === name).length > 1);
}

export function resolveScoreboardModes(template: GameTemplate, ids: readonly string[] = EMPTY_MODE_IDS) {
    const sources = new Map<string, ModeColumnSource>();
    /** Items no single rule decides (rules tie, or the base game has that name twice); they take points directly. */
    const directInputs: string[] = [];
    /** Each shown row's place in the table order: a replacement takes the place of the row it replaces. */
    const orderKeys = new Map<string, string>();
    const config = template.scoreboardModes;
    const enabled = normalizeModeIds(getPlayableModeOptions(config), ids);
    if (!config || !enabled.length) return { template, sources, directInputs, enabled, orderKeys };

    const active = config.columns.filter(entry => entry.requiredModeIds.length > 0 && covers(entry.requiredModeIds, enabled));
    const groups = new Map<string, typeof active>();
    for (const entry of active) {
        const group = groups.get(entry.column.name) ?? [];
        group.push(entry);
        groups.set(entry.column.name, group);
    }
    const resolved = [...template.columns];
    const aliases = new Map<string, string>();

    for (const [name, entries] of groups) {
        const baseRows = template.columns.filter(column => column.name === name);
        const winners = entries.filter(entry => !entries.some(other =>
            other.requiredModeIds.length > entry.requiredModeIds.length && covers(entry.requiredModeIds, other.requiredModeIds)));
        const base = baseRows[0];
        if (baseRows.length > 1 || winners.length !== 1) {
            // No single rule decides this item: score it by entering points directly.
            // The ID depends only on the board, so typed points survive switching expansions.
            directInputs.push(name);
            const owner = base ?? config.columns.find(entry => entry.column.name === name)!.column;
            const column: ScoreColumn = {
                id: `${owner.id}${DIRECT_INPUT_SUFFIX}`, name, formula: 'a1', inputType: 'keypad',
                isScoring: true, rounding: 'none', ...(owner.color ? { color: owner.color } : {}),
            };
            if (base) resolved[resolved.indexOf(base)] = column;
            else resolved.push(column);
            // Same-named base rows collapse into this one row while the expansion is active.
            for (const row of baseRows) {
                if (row !== base) resolved.splice(resolved.indexOf(row), 1);
                aliases.set(row.id, column.id);
            }
            for (const entry of entries) aliases.set(entry.column.id, column.id);
            orderKeys.set(column.id, owner.id);
            sources.set(column.id, {
                // Editing this row opens the definition it stands in for.
                column: base ?? winners[0].column,
                requiredModeIds: [...new Set(winners.flatMap(entry => entry.requiredModeIds))],
                replaced: !!base,
                direct: true,
            });
            continue;
        }
        const winner = winners[0];
        const anchor = base && canShareModeInput(base, winner.column) ? base
            : config.columns.find(entry => canShareModeInput(entry.column, winner.column))?.column;
        const column = anchor && anchor.id !== winner.column.id ? { ...winner.column, id: anchor.id } : winner.column;
        if (base) resolved[resolved.indexOf(base)] = column;
        else resolved.push(column);
        if (base) aliases.set(base.id, column.id);
        for (const entry of entries) aliases.set(entry.column.id, column.id);
        // An added row sits where its first definition (the one holding its quantity) is placed.
        orderKeys.set(column.id, base ? base.id : column.id);
        sources.set(column.id, {
            ...winner,
            replaced: !!base,
        });
    }

    const order = getRowOrder(template);
    const columns = byOrder(resolved, order, column => orderKeys.get(column.id) ?? column.id).map(column => {
        if (!column.variableMap) return column;
        const entries = Object.entries(column.variableMap);
        if (!entries.some(([, value]) => aliases.has(value.id) && aliases.get(value.id) !== value.id)) return column;
        return { ...column, variableMap: Object.fromEntries(entries.map(([key, value]) => [
            key, { ...value, id: aliases.get(value.id) ?? value.id },
        ])) };
    });
    return { template: { ...template, columns }, sources, directInputs, enabled, orderKeys };
}

export function getScoringTemplate(template: GameTemplate, ids?: readonly string[]): GameTemplate {
    return resolveScoreboardModes(template, ids).template;
}
