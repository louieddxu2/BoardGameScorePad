import type { ScoreboardMode } from '../../../types';
import { fitGroupButtons } from '../../../utils/scoreboardModes';
import { withGroup } from './ColumnModeGroups';

/** Marks a group's title row among the module rows of the module menu. */
export const GROUP_SLOT = 'g:';

/**
 * The rows the module menu shows, in order: each module outside groups, a title row for each group
 * where its first member stands, and the members of the open group under its title.
 */
export function visibleSlots(options: readonly ScoreboardMode[], open?: string): string[] {
    const seen = new Set<string>();
    const slots: string[] = [];
    for (const option of options) {
        if (!option.group) {
            slots.push(option.id);
            continue;
        }
        if (seen.has(option.group)) continue;
        seen.add(option.group);
        slots.push(GROUP_SLOT + option.group);
        if (option.group === open) slots.push(...options.filter(item => item.group === open).map(item => item.id));
    }
    return slots;
}

/** The group a module row at `index` falls in: the open group, when the row above is its title or one of its members. */
export function groupAbove(slots: readonly string[], index: number, options: readonly ScoreboardMode[], open?: string) {
    const above = slots[index - 1];
    if (!above || !open) return undefined;
    if (above === GROUP_SLOT + open) return open;
    return options.find(option => option.id === above)?.group === open ? open : undefined;
}

/**
 * The module list after `moved` was dropped among the shown rows. A module joins or leaves the open group
 * by where it landed; a group's title row brings all its members along.
 */
export function dropModes(options: readonly ScoreboardMode[], slots: readonly string[], moved: string, open?: string): ScoreboardMode[] {
    const option = options.find(item => item.id === moved);
    const target = option ? groupAbove(slots, slots.indexOf(moved), options, open) ?? '' : '';
    const placed = !option || target === (option.group ?? '') ? option : withGroup(options, option, target);
    const ordered = slots.flatMap(slot => {
        if (slot.startsWith(GROUP_SLOT)) {
            const name = slot.slice(GROUP_SLOT.length);
            return name === open ? [] : options.filter(item => item.group === name && item.id !== moved);
        }
        if (slot === moved && placed) return [placed];
        // Members of a folded group come with its title row.
        return options.filter(item => item.id === slot && (!item.group || item.group === open));
    });
    return fitGroupButtons(ordered);
}
