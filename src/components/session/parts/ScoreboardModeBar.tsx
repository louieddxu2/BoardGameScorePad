import { useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import type { ScoreboardMode } from '../../../types';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import { getBaseModeIds, getModeGroups, sameModeSet, type ModeGroup } from '../../../utils/scoreboardModes';
import UpwardSelectMenu, { type UpwardSelectMenuAnchor } from '../../shared/UpwardSelectMenu';
import { placeMenu } from '../../../utils/menuPlacement';

interface Props {
    options: readonly ScoreboardMode[];
    selected: readonly string[];
    readOnly: boolean;
    /** The whole item table is shown instead of this play's rows. */
    showAll: boolean;
    onToggleShowAll: () => void;
    /** Visible width of the grid, so the row stays put while the player columns scroll sideways. */
    width?: number;
    onSelect: (id: string) => void;
    /** Puts `toId` in the place of `fromId` in a group; empty ids mean a free place, or clearing one. */
    onSelectGroup: (group: string, fromId: string, toId: string) => void;
    /** Where each module's items sit in the table; a group's buttons follow it. */
    itemRanks?: ReadonlyMap<string, number>;
}

/** Brings a tapped choice fully into view inside the row's own horizontal scroll. */
const revealChoice = (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    const row = button.parentElement;
    if (!row) return;
    const left = button.offsetLeft - 8;
    const right = button.offsetLeft + button.offsetWidth + 8 - row.clientWidth;
    if (left < row.scrollLeft) row.scrollLeft = left;
    else if (right > row.scrollLeft) row.scrollLeft = right;
};

const chipClass = (active: boolean) => `shrink-0 rounded-lg border px-3 min-h-8 text-sm ${active
    ? 'border-brand-primary bg-brand-primary text-txt-on-color font-bold'
    : 'border-[rgb(var(--c-grid-cell-border))] text-txt-secondary'}`;

/** A value no menu option has, so nothing shows as chosen. */
const NO_CHOICE = '\u0000';

type Entry = { kind: 'mode'; option: ScoreboardMode } | { kind: 'group'; group: ModeGroup };

/** The expansion choices, shown as a row of the score grid below its add/toolbox row. */
export default function ScoreboardModeBar({ options, selected, readOnly, showAll, onToggleShowAll, width, onSelect, onSelectGroup, itemRanks }: Props) {
    const t = useScoreboardModesTranslation();
    /** The open group menu: the place it changes is held by `fromId` (empty for a free place). */
    const [menu, setMenu] = useState<{ group: ModeGroup; fromId: string; anchor: UpwardSelectMenuAnchor }>();
    // "Base game" is the base setup: the expansions marked as part of it, or none.
    const isBase = sameModeSet(selected, getBaseModeIds(options));
    // A group takes one button per place, where its first module is listed.
    const groups = getModeGroups(options);
    const entries: Entry[] = options.flatMap((option): Entry[] => {
        if (!option.group) return [{ kind: 'mode', option }];
        const group = groups.find(entry => entry.name === option.group)!;
        return group.members[0] === option ? [{ kind: 'group', group }] : [];
    });

    const rankOf = (option: ScoreboardMode) => itemRanks?.get(option.id) ?? Number.MAX_SAFE_INTEGER;
    /** A group's chosen modules in the order their items are listed. */
    const chosenOf = (group: ModeGroup) => showAll ? [] : group.members
        .map((member, index) => ({ member, index }))
        .filter(({ member }) => selected.includes(member.id))
        .sort((left, right) => rankOf(left.member) - rankOf(right.member) || left.index - right.index)
        .map(({ member }) => member);

    const openGroup = (event: MouseEvent<HTMLButtonElement>, group: ModeGroup, fromId: string) => {
        revealChoice(event);
        const rect = event.currentTarget.getBoundingClientRect();
        // Count the rows the menu will show: the free modules, this place's own, and "None".
        const rows = group.members.filter(member => member.id === fromId || !selected.includes(member.id)).length + (group.optional ? 1 : 0);
        setMenu({ group, fromId, anchor: placeMenu(rect, rows, { width: window.innerWidth, height: window.innerHeight }) });
    };

    /** One button per place in the group: the chosen modules in item order, then any free places. */
    const groupChips = (group: ModeGroup) => {
        const chosen = chosenOf(group);
        const places: (ScoreboardMode | undefined)[] = [...chosen, ...Array<undefined>(Math.max(0, group.pick - chosen.length)).fill(undefined)];
        return places.map((member, index) => {
            const label = !member ? group.name
                : group.pick > 1 || member.name.includes(group.name) ? member.name : t('groupChoice', { group: group.name, name: member.name });
            const fromId = member?.id ?? '';
            return <button type="button" key={`group:${group.name}:${index}`} aria-pressed={!!member} aria-haspopup="menu"
                aria-label={member && group.pick > 1 ? t('groupChoice', { group: group.name, name: member.name }) : undefined}
                aria-expanded={menu?.group.name === group.name && menu.fromId === fromId} disabled={readOnly}
                onClick={event => openGroup(event, group, fromId)}
                className={`${chipClass(!!member)} inline-flex items-center gap-1`}>
                {label}
                <ChevronDown size={14} className="shrink-0 opacity-70" />
            </button>;
        });
    };

    // The menu offers the place's own choice and the modules no other place holds.
    const menuMembers = menu
        ? menu.group.members.filter(member => showAll || member.id === menu.fromId || !selected.includes(member.id))
        : [];
    return (
        <div role="group" aria-label={t('select')}
            className="sticky left-0 z-10 flex min-h-12 items-center gap-2 overflow-x-auto no-scrollbar px-2 py-2 border-b border-[rgb(var(--c-grid-cell-border))] touch-pan-x"
            style={{ width: width ? `${width}px` : '100%', backgroundColor: 'rgb(var(--c-grid-cell-bg))' }}>
            <button type="button" aria-pressed={!showAll && isBase} disabled={readOnly}
                onClick={event => { revealChoice(event); onSelect(''); }} className={chipClass(!showAll && isBase)}>
                {t('original')}
            </button>
            {entries.map(entry => {
                if (entry.kind === 'group') return groupChips(entry.group);
                const { option } = entry;
                const active = !showAll && selected.includes(option.id);
                return <button type="button" key={option.id} aria-pressed={active} disabled={readOnly}
                    onClick={event => { revealChoice(event); onSelect(option.id); }} className={chipClass(active)}>
                    {option.name}
                </button>;
            })}
            <button type="button" aria-pressed={showAll} onClick={event => { revealChoice(event); onToggleShowAll(); }}
                className={`shrink-0 ml-auto rounded-lg border border-dashed px-3 min-h-8 text-sm ${showAll
                    ? 'border-brand-primary bg-brand-primary text-txt-on-color font-bold'
                    : 'border-[rgb(var(--c-grid-cell-border))] text-txt-secondary'}`}>
                {t('showAll')}
            </button>
            {menu && createPortal(
                <UpwardSelectMenu anchor={menu.anchor} onClose={() => setMenu(undefined)}
                    options={[
                        ...menuMembers.map(member => ({ value: member.id, label: member.name })),
                        ...(menu.group.optional ? [{ value: '', label: t('groupNone') }] : []),
                    ]}
                    selectedValue={showAll ? NO_CHOICE : menu.fromId || (menu.group.optional ? '' : NO_CHOICE)}
                    onSelect={id => { const { group, fromId } = menu; setMenu(undefined); onSelectGroup(group.name, fromId, id); }} />,
                document.body,
            )}
        </div>
    );
}
