import { useState, type ReactNode } from 'react';
import { ChoiceMenu } from '../AppSelect';
import { Check, ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import DraftField from '../../ui/DraftField';
import { ListRow, RowIcon } from '../../ui/ListRow';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { getBaseModeIds, type ModeGroup } from '../../../utils/scoreboardModes';

/** A module moved into a group (or out of all groups, with an empty name), taking on the group's settings. */
export function withGroup(options: readonly ScoreboardMode[], option: ScoreboardMode, group: string): ScoreboardMode {
    const { group: _group, groupPick: _pick, ...rest } = option;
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
    minimum: number;
    group: ModeGroup;
    options: readonly ScoreboardMode[];
    open: boolean;
    settings: boolean;
    setSettings: (show: boolean) => void;
    /** How many members this item is ticked for, shown while the group is folded. */
    checked: number;
    onToggle: () => void;
    onSave: (options: ScoreboardMode[]) => void;
    onRenamed: (name: string) => void;
    /** The drag handle that moves the whole group. */
    handle?: ReactNode;
}

/** The title and default summary stay visible even when the group is folded. */
export default function ColumnModeGroupHeader({ minimum, group, options, open, settings, setSettings, checked, onToggle, onSave, onRenamed, handle }: Props) {
    const t = useScoreboardModesTranslation();
    /** The name just typed belongs to another group, so the field went back to the old one. */
    const [taken, setTaken] = useState(false);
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

    const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
    const buttonCount = (n: number) => n === 1 ? t('groupOneButton') : t('groupButtons', { n: String(n) });
    const savePick = (next: number) => onSave(updateGroup(options, group.name, ({ groupPick: _pick, ...rest }) => next > 1 ? { ...rest, groupPick: next } : rest));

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
            <button type="button" aria-expanded={!!trigger}
                aria-label={t('groupButtonCount', { group: group.name })} onClick={event => setTrigger(event.currentTarget)}
                className="field flex shrink-0 items-center justify-between gap-1 h-10 px-2 text-xs">
                {buttonCount(group.pick)}<ChevronDown size={15} />
            </button>
        </ListRow>
        {trigger && <ChoiceMenu compact trigger={trigger} value={String(group.pick)}
            options={Array.from({ length: group.members.length - minimum + 1 }, (_, i) => ({
                value: String(i + minimum), label: buttonCount(i + minimum)
            }))}
            onClose={() => setTrigger(null)} onChange={value => savePick(Number(value))} />}
        <button type="button" aria-pressed={settings} onClick={() => setSettings(!settings)}
            className={`ml-4 mt-1 mb-1 flex min-h-9 w-[calc(100%-1rem)] items-center justify-between gap-2 rounded-lg border px-3 text-left text-xs
                ${settings ? 'border-brand-primary bg-brand-primary/10 text-brand-primary font-bold'
                    : 'border-surface-border text-txt-secondary'}`}>
            {settings ? <>
                <span aria-live="polite">{t('groupDefaults')} {defaults.length}/{group.pick}</span>
                <Check size={16} className="shrink-0" />
            </> : <>
                <span className="truncate">{t('defaultSummary', { names: names.join(t('listSep')) || t('noDefaults') })}</span>
                <Pencil size={14} className="shrink-0" />
            </>}
        </button>
        {taken && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateGroup')}</p>}
    </>);
}
