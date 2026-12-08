import { useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import type { ScoreboardMode } from '../../../types';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import { getBaseModeIds, getModeGroups, sameModeSet, type ModeGroup } from '../../../utils/scoreboardModes';
import UpwardSelectMenu, { type UpwardSelectMenuAnchor } from '../../shared/UpwardSelectMenu';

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
    /** Picks a member of a group of alternatives; the empty id leaves the group unused. */
    onSelectGroup: (group: string, id: string) => void;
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

/** The expansion choices, shown as a row of the score grid below its add/toolbox row. */
export default function ScoreboardModeBar({ options, selected, readOnly, showAll, onToggleShowAll, width, onSelect, onSelectGroup }: Props) {
    const t = useScoreboardModesTranslation();
    const [menu, setMenu] = useState<{ group: ModeGroup; anchor: UpwardSelectMenuAnchor }>();
    // "Base game" is the base setup: the expansions marked as part of it, or none.
    const isBase = sameModeSet(selected, getBaseModeIds(options));
    // A group of alternatives takes one chip, at the place of its first module.
    const groups = getModeGroups(options);
    const entries: Entry[] = options.flatMap((option): Entry[] => {
        if (!option.group) return [{ kind: 'mode', option }];
        const group = groups.find(entry => entry.name === option.group)!;
        return group.members[0] === option ? [{ kind: 'group', group }] : [];
    });

    const openGroup = (event: MouseEvent<HTMLButtonElement>, group: ModeGroup) => {
        revealChoice(event);
        const rect = event.currentTarget.getBoundingClientRect();
        const menuWidth = Math.min(Math.max(160, rect.width), window.innerWidth - 16);
        setMenu({ group, anchor: {
            bottom: window.innerHeight - rect.top, top: rect.bottom, width: menuWidth,
            left: Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8)),
        } });
    };

    const groupChip = (group: ModeGroup) => {
        const chosen = showAll ? undefined : group.members.find(member => selected.includes(member.id));
        const label = !chosen ? group.name
            : chosen.name.includes(group.name) ? chosen.name : t('groupChoice', { group: group.name, name: chosen.name });
        return <button type="button" key={`group:${group.name}`} aria-pressed={!!chosen} aria-haspopup="menu"
            aria-expanded={menu?.group.name === group.name} disabled={readOnly}
            onClick={event => openGroup(event, group)}
            className={`${chipClass(!!chosen)} inline-flex items-center gap-1`}>
            {label}
            <ChevronDown size={14} className="shrink-0 opacity-70" />
        </button>;
    };

    const chosenInMenu = menu?.group.members.find(member => selected.includes(member.id));
    return (
        <div role="group" aria-label={t('select')}
            className="sticky left-0 z-10 flex min-h-12 items-center gap-2 overflow-x-auto no-scrollbar px-2 py-2 border-b border-[rgb(var(--c-grid-cell-border))] touch-pan-x"
            style={{ width: width ? `${width}px` : '100%', backgroundColor: 'rgb(var(--c-grid-cell-bg))' }}>
            <button type="button" aria-pressed={!showAll && isBase} disabled={readOnly}
                onClick={event => { revealChoice(event); onSelect(''); }} className={chipClass(!showAll && isBase)}>
                {t('original')}
            </button>
            {entries.map(entry => {
                if (entry.kind === 'group') return groupChip(entry.group);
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
                        ...menu.group.members.map(member => ({ value: member.id, label: member.name })),
                        ...(menu.group.optional ? [{ value: '', label: t('groupNone') }] : []),
                    ]}
                    selectedValue={showAll ? '\u0000' : chosenInMenu?.id ?? (menu.group.optional ? '' : '\u0000')}
                    onSelect={id => { const { group } = menu; setMenu(undefined); onSelectGroup(group.name, id); }} />,
                document.body,
            )}
        </div>
    );
}
