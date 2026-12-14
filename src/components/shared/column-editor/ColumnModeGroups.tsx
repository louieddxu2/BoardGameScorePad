import { useState, type ReactNode } from 'react';
import BottomPanel from '../../ui/BottomPanel';
import { ChevronDown, ChevronRight } from 'lucide-react';
import DraftField from '../../ui/DraftField';
import { ListRow, RowIcon } from '../../ui/ListRow';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { getBaseModeIds, toggleMode, type ModeGroup } from '../../../utils/scoreboardModes';

/** A module moved into a group (or out of all groups, with an empty name), taking on the group's settings. */
export function withGroup(options: readonly ScoreboardMode[], option: ScoreboardMode, group: string): ScoreboardMode {
    const { group: _group, groupOptional: _optional, groupPick: _pick, ...rest } = option;
    if (!group) {
        // Leaving a group must not create an independent default with no editor control.
        const { inBase: _default, ...independent } = rest;
        return independent;
    }
    const member = options.find(item => item.id !== option.id && item.group === group);
    return {
        ...rest,
        group,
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

/** The title and default summary stay visible even when the group is folded. */
export default function ColumnModeGroupHeader({ group, options, open, checked, onToggle, onSave, onRenamed, handle }: Props) {
    const t = useScoreboardModesTranslation();
    /** The name just typed belongs to another group, so the field went back to the old one. */
    const [taken, setTaken] = useState(false);
    const [settings, setSettings] = useState(false);
    const defaults = getBaseModeIds(group.members);
    const names = group.members.filter(member => defaults.includes(member.id)).map(member => member.name);
    const rename = (name: string) => {
        if (options.some(option => option.group === name)) {
            setTaken(true);
            return;
        }
        onSave(updateGroup(options, group.name, option => ({ ...option, group: name })));
        onRenamed(name);
    };

    const toggleDefault = (id: string) => {
        const next = toggleMode(group.members, defaults, id);
        onSave(updateGroup(options, group.name, ({ inBase: _default, ...member }) =>
            next.includes(member.id) ? { ...member, inBase: true } : member));
    };
    const savePick = (next: number) => onSave(updateGroup(options, group.name, ({ groupPick: _pick, ...rest }) => next > 1 ? { ...rest, groupPick: next } : rest));
    /** Up to every module of the group; a larger number set before modules were deleted stays selectable. */
    const picks = Array.from({ length: Math.max(group.members.length, group.pick) }, (_, index) => index + 1);

    /** Takes every member out of the group; the modules themselves stay. */
    const ungroup = () => onSave(options.map(option => option.group === group.name ? withGroup(options, option, '') : option));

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
            <button type="button" aria-haspopup="dialog" aria-expanded={settings}
                aria-label={t('groupSettings', { group: group.name })} onClick={() => setSettings(true)}
                className="field flex shrink-0 items-center justify-between gap-1 h-10 px-2 text-xs">
                {t('groupPickShort', { n: String(group.pick) })}<ChevronDown size={15} />
            </button>
        </ListRow>
        <button type="button" aria-haspopup="dialog" aria-expanded={settings} onClick={() => setSettings(true)}
            className={`block min-h-10 max-w-full text-left text-xs text-txt-secondary break-words ${handle === undefined ? 'pl-9' : 'pl-[4.25rem]'}`}>
            {t('defaultSummary', { names: names.join(t('listSep')) || t('noDefaults') })}
        </button>
        {settings && <BottomPanel id="module-group-settings" title={t('groupSettings', { group: group.name })}
            closeLabel={t('closeMenu')} onClose={() => setSettings(false)}
            footer={<button type="button" onClick={() => setSettings(false)}
                className="w-full min-h-11 rounded-xl bg-brand-primary text-sm font-bold text-txt-on-color">{t('done')}</button>}>
            <fieldset className="min-w-0 py-2">
                <legend className="text-sm font-bold text-txt-secondary">{t('groupLimit')}</legend>
                <div className="flex flex-wrap gap-2">
                    {picks.map(pick => (
                        <button key={pick} type="button" aria-pressed={pick === group.pick}
                            aria-label={t('groupPickShort', { n: String(pick) })}
                            onClick={() => savePick(pick)}
                            className={`min-h-11 min-w-11 rounded-lg border px-2 text-sm font-bold ${pick === group.pick
                                ? 'border-brand-primary bg-brand-primary text-txt-on-color'
                                : 'border-surface-border bg-modal-bg text-txt-primary'}`}>
                            {pick}
                        </button>
                    ))}
                </div>
            </fieldset>
            <fieldset className="mt-3 min-w-0">
                <legend className="w-full pb-2 text-sm font-bold text-txt-secondary">
                    {t('groupDefaults')} <span aria-live="polite" className="float-right">{defaults.length}/{group.pick}</span>
                </legend>
                {group.members.map(member => {
                    const selected = defaults.includes(member.id);
                    const disabled = !selected && group.pick > 1 && defaults.length >= group.pick;
                    return <label key={member.id}
                        className={`flex min-h-11 items-center gap-3 border-t border-surface-border px-2 text-sm text-txt-primary ${disabled ? 'opacity-50' : ''}`}>
                        <input type="checkbox" checked={selected} disabled={disabled} onChange={() => toggleDefault(member.id)} />
                        <span className="min-w-0 break-words">{member.name}</span>
                    </label>;
                })}
            </fieldset>
        </BottomPanel>}
        {taken && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateGroup')}</p>}
    </>);
}
