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
    /** Keeps the room of the module rows' drag handles, so the buttons on the right line up with theirs. */
    handleSpace: boolean;
}

const fieldClass = 'rounded border border-surface-border bg-modal-bg px-1 py-1 text-sm';

/**
 * The title row of a group of modules in the module menu: it folds the group, renames it, adds a module
 * to it and dissolves it. An open group shows its settings (how many a game uses, and whether it may be
 * left unchosen) under the title; a folded one shows them in short.
 */
export default function ColumnModeGroupHeader({ group, options, busy, open, checked, onToggle, onAdd, onSave, onRenamed, handleSpace }: Props) {
    const t = useScoreboardModesTranslation();
    /** The name and count being typed; stored when the field is left. */
    const [name, setName] = useState<string>();
    const [pick, setPick] = useState<string>();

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

    /** Takes every member out of the group; the modules themselves stay. */
    const ungroup = () => onSave(options.map(option => option.group === group.name ? withGroup(options, option, '') : option));

    const toggleOptional = () => onSave(updateGroup(options, group.name,
        ({ groupOptional: _optional, ...rest }) => group.optional ? rest : { ...rest, groupOptional: true }));

    const [before, after = ''] = t('groupPick').split('{n}');
    const summary = t('groupPickShort', { n: String(group.pick) }) + (group.optional ? ` · ${t('groupOptionalShort')}` : '');
    return <>
        <div data-reveal className="flex min-h-11 items-center gap-1">
            <button type="button" aria-expanded={open} aria-label={t('groupToggle', { group: group.name })} onClick={onToggle}
                className="shrink-0 w-8 h-10 flex items-center justify-center text-txt-muted">
                <ChevronRight size={18} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
            </button>
            <span className="relative flex-1 min-w-0">
                <input aria-label={t('groupRename', { group: group.name })} value={name ?? group.name} maxLength={60}
                    data-group-name={group.name} disabled={busy}
                    onChange={event => setName(event.target.value)}
                    onBlur={() => void rename()} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    className="w-full rounded border border-surface-border bg-modal-bg py-2 pl-2 pr-7 text-sm font-bold focus:border-brand-primary outline-none" />
                <Pencil size={12} aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-txt-muted" />
            </span>
            <button type="button" aria-label={t('groupAddTo', { group: group.name })} title={t('groupAddTo', { group: group.name })}
                disabled={busy} onClick={onAdd}
                className="shrink-0 w-12 flex items-center justify-center gap-0.5 rounded border border-brand-primary py-1 text-[11px] font-bold text-brand-primary disabled:opacity-50">
                <Plus size={12} />{t('groupAddShort')}
            </button>
            <button type="button" aria-label={t('groupUngroup', { group: group.name })} title={t('groupUngroup', { group: group.name })}
                disabled={busy} onClick={() => void ungroup()}
                className="shrink-0 w-9 h-9 flex items-center justify-center disabled:opacity-50">
                <span className="rounded border border-dashed border-surface-border px-1 py-1 text-[11px] text-txt-muted hover:text-status-danger">{t('groupUngroupShort')}</span>
            </button>
            {handleSpace && <span aria-hidden className="shrink-0 w-7" />}
        </div>
        {open ? <div data-reveal className="ml-9 mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-txt-secondary">
            <label className="flex items-center gap-1">
                {before.trim()}
                <input type="text" inputMode="numeric" aria-label={t('groupPickOf', { group: group.name })}
                    value={pick ?? String(group.pick)} disabled={busy}
                    onFocus={event => event.target.select()}
                    onChange={event => setPick(event.target.value)}
                    onBlur={() => void savePick()} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    className={`${fieldClass} w-10 text-center text-txt-primary`} />
                {after.trim()}
            </label>
            <label className="flex min-h-10 items-center gap-1.5">
                <input type="checkbox" checked={group.optional} disabled={busy} onChange={() => void toggleOptional()}
                    aria-label={t('groupOptionalOf', { group: group.name })} />
                {t('groupOptional')}
            </label>
        </div> : <p className="ml-9 -mt-1 mb-1 text-xs text-txt-muted">
            {summary}{checked > 0 && <span className="font-bold text-brand-primary"> · {t('groupChecked', { n: String(checked) })}</span>}
        </p>}
    </>;
}
