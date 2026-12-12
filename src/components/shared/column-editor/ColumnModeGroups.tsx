import { useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import DraftField from '../../ui/DraftField';
import { ListRow, RowIcon } from '../../ui/ListRow';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import type { ModeGroup } from '../../../utils/scoreboardModes';

/** A module moved into a group (or out of all groups, with an empty name), taking on the group's settings. */
export function withGroup(options: readonly ScoreboardMode[], option: ScoreboardMode, group: string): ScoreboardMode {
    const { group: _group, groupOptional: _optional, groupPick: _pick, ...rest } = option;
    if (!group) return rest;
    const member = options.find(item => item.id !== option.id && item.group === group);
    return {
        ...rest,
        group,
        ...(member?.groupOptional ? { groupOptional: true } : {}),
        ...(member?.groupPick && member.groupPick > 1 ? { groupPick: member.groupPick } : {}),
    };
}

/** The modules with every member of `group` changed by `update`. */
const updateGroup = (options: readonly ScoreboardMode[], group: string, update: (option: ScoreboardMode) => ScoreboardMode) =>
    options.map(option => option.group === group ? update(option) : option);

interface Props {
    group: ModeGroup;
    options: readonly ScoreboardMode[];
    open: boolean;
    /** How many members this item is ticked for, shown while the group is folded. */
    checked: number;
    onToggle: () => void;
    onSave: (options: ScoreboardMode[]) => void;
    onRenamed: (name: string) => void;
    /** The drag handle that moves the whole group. */
    handle?: ReactNode;
}

/**
 * The one-line title row of a group of modules in the module menu: it drags the group, folds it, renames it,
 * sets how many a game uses and whether it may be left unchosen, and dissolves it. The number is picked from
 * a list, so the name is the only thing typed here.
 */
export default function ColumnModeGroupHeader({ group, options, open, checked, onToggle, onSave, onRenamed, handle }: Props) {
    const t = useScoreboardModesTranslation();
    /** The name just typed belongs to another group, so the field went back to the old one. */
    const [taken, setTaken] = useState(false);
    const rename = (name: string) => {
        if (options.some(option => option.group === name)) {
            setTaken(true);
            return;
        }
        onSave(updateGroup(options, group.name, option => ({ ...option, group: name })));
        onRenamed(name);
    };

    const savePick = (next: number) => onSave(updateGroup(options, group.name, ({ groupPick: _pick, ...rest }) => next > 1 ? { ...rest, groupPick: next } : rest));
    /** Up to every module of the group; a larger number set before modules were deleted stays selectable. */
    const picks = Array.from({ length: Math.max(group.members.length, group.pick) }, (_, index) => index + 1);

    /** Takes every member out of the group; the modules themselves stay. */
    const ungroup = () => onSave(options.map(option => option.group === group.name ? withGroup(options, option, '') : option));

    const toggleOptional = () => onSave(updateGroup(options, group.name,
        ({ groupOptional: _optional, ...rest }) => group.optional ? rest : { ...rest, groupOptional: true }));

    return (<>
        <ListRow handle={handle}
            lead={<button type="button" aria-expanded={open} aria-label={t('groupToggle', { group: group.name })} onClick={onToggle}
                title={checked > 0 ? t('groupChecked', { n: String(checked) }) : undefined}
                className="relative w-8 h-10 flex items-center justify-center text-txt-muted">
                <ChevronRight size={18} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                {!open && checked > 0 && <span aria-hidden className="absolute top-1 right-0.5 min-w-[14px] h-[14px] rounded-full bg-brand-primary px-0.5 text-[10px] leading-[14px] font-bold text-txt-on-color">{checked}</span>}
            </button>}
            actions={
                <RowIcon label={t('groupUngroup', { group: group.name })} onClick={ungroup}>
                    <span className="rounded border border-dashed border-surface-border p-1">{t('groupUngroupShort')}</span>
                </RowIcon>
            }>
            <DraftField label={t('groupRename', { group: group.name })} value={group.name} maxLength={60} data-group-name={group.name}
                onEdit={() => setTaken(false)} onCommit={rename} className="flex-1 min-w-[3.5rem] font-bold" />
            <select aria-label={t('groupPickOf', { group: group.name })} value={group.pick}
                onChange={event => savePick(Number(event.target.value))}
                className="field shrink-0 w-[4.25rem] h-10 px-1 text-xs">
                {picks.map(pick => <option key={pick} value={pick}>{t('groupPickShort', { n: String(pick) })}</option>)}
            </select>
            <label className="shrink-0 flex min-h-10 items-center gap-1 px-1 text-xs text-txt-secondary">
                <input type="checkbox" checked={group.optional} onChange={toggleOptional}
                    aria-label={t('groupOptionalOf', { group: group.name })} />
                {t('groupOptionalShort')}
            </label>
        </ListRow>
        {taken && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateGroup')}</p>}
    </>);
}
