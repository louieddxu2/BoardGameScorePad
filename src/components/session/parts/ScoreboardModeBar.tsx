import { useLayoutEffect, useState, type MouseEvent } from 'react';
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
    /** Visible width of the grid, so the row stays put while the player columns scroll sideways. */
    width?: number;
    onSelect: (id: string) => void;
    /** Puts `toId` in the place of `fromId` in a group; empty ids mean a free place, or clearing one. */
    onSelectGroup: (group: string, fromId: string, toId: string) => void;
    /** Where each module's items sit in the table; a group's buttons follow it. */
    itemRanks?: ReadonlyMap<string, number>;
    /** Names of the base game's own items; a group named like one offers that plain item first. */
    baseRowNames?: ReadonlySet<string>;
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

type Entry = { kind: 'mode'; option: ScoreboardMode } | { kind: 'group'; group: ModeGroup };

/** One line of the bar; it scrolls sideways on its own when it is too long for the screen. */
const rowClass = 'relative flex min-h-10 items-center gap-2 overflow-x-auto no-scrollbar px-2 touch-pan-x';

/** The expansion choices, shown as a row of the score grid below its add/toolbox row. */
export default function ScoreboardModeBar({ options, selected, readOnly, width, onSelect, onSelectGroup, itemRanks, baseRowNames }: Props) {
    const t = useScoreboardModesTranslation();
    /** The open group menu: the place it changes is held by `fromId` (empty for a free place). */
    const [menu, setMenu] = useState<{ group: ModeGroup; fromId: string; button: HTMLButtonElement; rows: number; anchor: UpwardSelectMenuAnchor }>();
    // The grid can reflow after the menu opens, for example when player widths settle.
    const button = menu?.button;
    const rows = menu?.rows;
    useLayoutEffect(() => {
        if (!button || !rows) return;
        const reposition = (event?: Event) => {
            // Scrolling inside the popup itself does not move the trigger.
            if (event?.type === 'scroll' && event.target instanceof Element && !event.target.contains(button)) return;
            if (!button.isConnected) return setMenu(undefined);
            const anchor = placeMenu(button.getBoundingClientRect(), rows, { width: window.innerWidth, height: window.innerHeight });
            setMenu(current => current?.button === button ? { ...current, anchor } : current);
        };
        const grid = button.closest('#live-grid-container');
        const observer = grid && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => reposition()) : null;
        if (grid) observer?.observe(grid);
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', reposition);
            window.removeEventListener('scroll', reposition, true);
        };
    }, [button, rows]);

    // "Default" is the base setup: the modules marked as part of it, or none.
    const isBase = sameModeSet(selected, getBaseModeIds(options));
    // Modules switched on and off share the first line, and a lone group that picks one module stands
    // among them in the order of the module list. Several such groups share a line of their own below
    // (or the first line when nothing else is there). A group that uses several modules gets a line of
    // its own, headed by its name, so its places read as one set.
    const groups = getModeGroups(options);
    const modes: Entry[] = options.filter(option => !option.group).map(option => ({ kind: 'mode', option }));
    const singleGroups: Entry[] = groups.filter(group => group.pick === 1).map(group => ({ kind: 'group', group }));
    const ownLine = modes.length > 0 && singleGroups.length > 1;
    const positionOf = (entry: Entry) => options.indexOf(entry.kind === 'mode' ? entry.option : entry.group.members[0]);
    const firstLine = ownLine ? modes : [...modes, ...singleGroups].sort((left, right) => positionOf(left) - positionOf(right));
    const choiceLine = ownLine ? singleGroups : [];
    const setGroups = groups.filter(group => group.pick > 1);
    const renderEntry = (entry: Entry) => {
        if (entry.kind === 'group') return groupChips(entry.group);
        const { option } = entry;
        const active = selected.includes(option.id);
        return <button type="button" key={option.id} aria-pressed={active} disabled={readOnly}
            onClick={event => { revealChoice(event); onSelect(option.id); }} className={chipClass(active)}>
            {option.name}
        </button>;
    };

    const rankOf = (option: ScoreboardMode) => itemRanks?.get(option.id) ?? Number.MAX_SAFE_INTEGER;
    /** A group's chosen modules in the order their items are listed. */
    const chosenOf = (group: ModeGroup) => group.members
        .map((member, index) => ({ member, index }))
        .filter(({ member }) => selected.includes(member.id))
        .sort((left, right) => rankOf(left.member) - rankOf(right.member) || left.index - right.index)
        .map(({ member }) => member);

    const openGroup = (event: MouseEvent<HTMLButtonElement>, group: ModeGroup, fromId: string) => {
        revealChoice(event);
        const rect = event.currentTarget.getBoundingClientRect();
        // Count the rows the menu will show: the free modules, this place's own, and "None".
        const rows = group.members.filter(member => member.id === fromId || !selected.includes(member.id)).length + 1;
        setMenu({ group, fromId, button: event.currentTarget, rows, anchor: placeMenu(rect, rows, { width: window.innerWidth, height: window.innerHeight }) });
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
        ? menu.group.members.filter(member => member.id === menu.fromId || !selected.includes(member.id))
        : [];
    return (
        <div role="group" aria-label={t('select')}
            className="sticky left-0 z-10 flex flex-col gap-1 py-1 border-b border-[rgb(var(--c-grid-cell-border))]"
            style={{ width: width ? `${width}px` : '100%', backgroundColor: 'rgb(var(--c-grid-cell-bg))' }}>
            <div className={rowClass}>
                <button type="button" aria-pressed={isBase} disabled={readOnly}
                    onClick={event => { revealChoice(event); onSelect(''); }} className={chipClass(isBase)}>
                    {t('original')}
                </button>
                {firstLine.map(renderEntry)}
            </div>
            {choiceLine.length > 0 && <div className={rowClass}>{choiceLine.map(renderEntry)}</div>}
            {setGroups.map(group => (
                <div key={group.name} role="group" aria-label={group.name} className={rowClass}>
                    <span className="shrink-0 text-xs text-txt-secondary">{group.name}</span>
                    {groupChips(group)}
                </div>
            ))}
            {menu && createPortal(
                <UpwardSelectMenu anchor={menu.anchor} onClose={() => setMenu(undefined)}
                    options={[
                        // Leaving a group unchosen keeps the base item of the same name, so that
                        // plain item comes first and the modules that replace it follow.
                        ...(baseRowNames?.has(menu.group.name) ? [{ value: '', label: menu.group.name }] : []),
                        ...menuMembers.map(member => ({ value: member.id, label: member.name })),
                        ...(!baseRowNames?.has(menu.group.name) ? [{ value: '', label: t('groupNone') }] : []),
                    ]}
                    selectedValue={menu.fromId}
                    onSelect={id => { const { group, fromId } = menu; setMenu(undefined); onSelectGroup(group.name, fromId, id); }} />,
                document.body,
            )}
        </div>
    );
}
