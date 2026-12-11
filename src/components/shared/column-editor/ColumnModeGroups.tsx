import { useState } from 'react';
import { ChevronRight, Pencil, Plus } from 'lucide-react';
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
    busy: boolean;
    open: boolean;
    /** How many members this item is ticked for, shown while the group is folded. */
    checked: number;
    onToggle: () => void;
    onAdd: () => void;
    onSave: (options: ScoreboardMode[]) => Promise<boolean>;
    onRenamed: (name: string) => void;
}

const fieldClass = 'rounded border border-surface-border bg-modal-bg px-1 py-1 text-sm';

/**
 * The title row of a group of modules in the module menu: it folds the group, renames it, adds a
 * module to it, and opens the group's settings (how many a game uses, and whether it may be left unchosen).
 */
export default function ColumnModeGroupHeader({ group, options, busy, open, checked, onToggle, onAdd, onSave, onRenamed }: Props) {
    const t = useScoreboardModesTranslation();
    /** The name and count being typed; stored when the field is left. */
    const [name, setName] = useState<string>();
    const [pick, setPick] = useState<string>();
    const [settings, setSettings] = useState(false);

    const rename = async () => {
        const typed = name?.trim();
        setName(undefined);
        if (!typed || typed === group.name || options.some(option => option.group === typed)) return;
        if (await onSave(updateGroup(options, group.name, option => ({ ...option, group: typed })))) onRenamed(typed);
    };

    const savePick = async () => {
        const typed = pick;
        setPick(undefined);
        if (typed === undefined) return;
        const value = Number(typed);
        const next = Number.isInteger(value) && value > 1 ? value : 1;
        if (next === group.pick) return;
        await onSave(updateGroup(options, group.name, ({ groupPick: _pick, ...rest }) => next > 1 ? { ...rest, groupPick: next } : rest));
    };

    const toggleOptional = () => onSave(updateGroup(options, group.name,
        ({ groupOptional: _optional, ...rest }) => group.optional ? rest : { ...rest, groupOptional: true }));

    const [before, after = ''] = t('groupPick').split('{n}');
    const summary = t('groupPickShort', { n: String(group.pick) }) + (group.optional ? ` · ${t('groupOptionalShort')}` : '');
    return <>
        <div data-reveal className="flex min-h-10 items-center gap-1 rounded-lg">
            <button type="button" aria-expanded={open} aria-label={t('groupToggle', { group: group.name })} onClick={onToggle}
                className="shrink-0 w-7 h-9 flex items-center justify-center text-txt-muted">
                <ChevronRight size={16} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
            </button>
            <span className="relative flex-1 min-w-0">
                <input aria-label={t('groupRename', { group: group.name })} value={name ?? group.name} maxLength={60}
                    data-group-name={group.name} disabled={busy}
                    onChange={event => setName(event.target.value)}
                    onBlur={() => void rename()} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    className="w-full rounded border border-surface-border bg-modal-bg py-1.5 pl-2 pr-6 text-sm font-bold focus:border-brand-primary outline-none" />
                <Pencil size={12} aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-txt-muted" />
            </span>
            {!open && checked > 0 && <span className="shrink-0 text-[11px] font-bold text-brand-primary">{t('groupChecked', { n: String(checked) })}</span>}
            <button type="button" aria-expanded={settings} aria-label={t('groupSettingsOf', { group: group.name })}
                onClick={() => setSettings(!settings)}
                className="shrink-0 max-w-[6rem] truncate rounded border border-surface-border px-1.5 py-0.5 text-[11px] text-txt-secondary">
                {summary}
            </button>
            <button type="button" aria-label={t('groupAddTo', { group: group.name })} title={t('groupAddTo', { group: group.name })}
                disabled={busy} onClick={onAdd}
                className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-brand-primary disabled:opacity-50">
                <Plus size={16} />
            </button>
        </div>
        {settings && <div data-reveal className="mb-1 ml-8 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-alt px-2 py-1 text-sm text-txt-secondary">
            <label className="flex items-center gap-1">
                {before.trim()}
                <input type="text" inputMode="numeric" aria-label={t('groupPickOf', { group: group.name })}
                    value={pick ?? String(group.pick)} disabled={busy}
                    onFocus={event => event.target.select()}
                    onChange={event => setPick(event.target.value)}
                    onBlur={() => void savePick()} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    className={`${fieldClass} w-9 text-center text-txt-primary`} />
                {after.trim()}
            </label>
            <label className="flex min-h-9 items-center gap-1">
                <input type="checkbox" checked={group.optional} disabled={busy} onChange={() => void toggleOptional()}
                    aria-label={t('groupOptionalOf', { group: group.name })} />
                {t('groupOptional')}
            </label>
        </div>}
    </>;
}
