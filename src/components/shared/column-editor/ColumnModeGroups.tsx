import { useState } from 'react';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { getModeGroups, type ModeGroup } from '../../../utils/scoreboardModes';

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
    options: readonly ScoreboardMode[];
    busy: boolean;
    onSave: (options: ScoreboardMode[]) => Promise<boolean>;
}

const fieldClass = 'rounded border border-surface-border bg-modal-bg px-1 py-1 text-sm';

/** The settings of each group of modules: its name, how many a game uses, and whether it may be left unchosen. */
export default function ColumnModeGroups({ options, busy, onSave }: Props) {
    const t = useScoreboardModesTranslation();
    /** Names and counts being typed, by group; stored when the field is left. */
    const [names, setNames] = useState<Record<string, string>>({});
    const [picks, setPicks] = useState<Record<string, string>>({});
    const groups = getModeGroups(options);
    if (!groups.length) return null;

    const rename = async (group: ModeGroup) => {
        const typed = names[group.name];
        setNames(({ [group.name]: _done, ...rest }) => rest);
        const next = typed?.trim();
        if (!next || next === group.name) return;
        await onSave(updateGroup(options, group.name, option => ({ ...option, group: next })));
    };

    const setPick = async (group: ModeGroup) => {
        const typed = picks[group.name];
        setPicks(({ [group.name]: _done, ...rest }) => rest);
        if (typed === undefined) return;
        const value = Number(typed);
        const pick = Number.isInteger(value) && value > 1 ? value : 1;
        if (pick === group.pick) return;
        await onSave(updateGroup(options, group.name, ({ groupPick: _pick, ...rest }) => pick > 1 ? { ...rest, groupPick: pick } : rest));
    };

    const toggleOptional = (group: ModeGroup) => onSave(updateGroup(options, group.name,
        ({ groupOptional: _optional, ...rest }) => group.optional ? rest : { ...rest, groupOptional: true }));

    const [before, after = ''] = t('groupPick').split('{n}');
    return (
        <div className="mt-2 flex flex-col gap-1 border-t border-surface-border pt-2">
            <span className="px-1 text-xs font-bold text-txt-muted">{t('groupsHeading')}</span>
            {groups.map(group => (
                <div key={group.name} data-reveal className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm text-txt-secondary">
                    <input aria-label={t('groupRename', { group: group.name })} value={names[group.name] ?? group.name} maxLength={60}
                        disabled={busy} onChange={event => setNames({ ...names, [group.name]: event.target.value })}
                        onBlur={() => void rename(group)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                        className={`${fieldClass} w-24 min-w-0 font-bold text-txt-primary`} />
                    <label className="flex items-center gap-1">
                        {before.trim()}
                        <input type="text" inputMode="numeric" aria-label={t('groupPickOf', { group: group.name })}
                            value={picks[group.name] ?? String(group.pick)} disabled={busy}
                            onFocus={event => event.target.select()}
                            onChange={event => setPicks({ ...picks, [group.name]: event.target.value })}
                            onBlur={() => void setPick(group)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                            className={`${fieldClass} w-9 text-center text-txt-primary`} />
                        {after.trim()}
                    </label>
                    <label className="flex min-h-9 items-center gap-1">
                        <input type="checkbox" checked={group.optional} disabled={busy} onChange={() => void toggleOptional(group)}
                            aria-label={t('groupOptionalOf', { group: group.name })} />
                        {t('groupOptional')}
                    </label>
                </div>
            ))}
        </div>
    );
}
