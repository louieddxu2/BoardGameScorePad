import React, { useEffect, useId, useState } from 'react';
import { Layers } from 'lucide-react';
import { db } from '../../db';
import type { ScoreboardMode } from '../../types';
import { parseBggIds } from '../../utils/scoreboardModes';

export interface ModuleSettingsDraft {
    /** What is typed for each module, by module ID. */
    bggIds: Record<string, string>;
    groups: Record<string, string>;
    /** Group names that may be left with none chosen. */
    optionalGroups: string[];
}

type Key = 'modules_section' | 'modules_desc' | 'modules_placeholder' | 'modules_group_placeholder' | 'modules_group_optional';

interface Props {
    options: readonly ScoreboardMode[];
    draft: ModuleSettingsDraft;
    onChange: (draft: ModuleSettingsDraft) => void;
    t: (key: Key) => string;
}

/** The draft for a board's modules, as the settings page edits it. */
export function createModuleSettingsDraft(options: readonly ScoreboardMode[]): ModuleSettingsDraft {
    return {
        bggIds: Object.fromEntries(options.map(option => [option.id, (option.bggIds ?? []).join(', ')])),
        groups: Object.fromEntries(options.map(option => [option.id, option.group ?? ''])),
        optionalGroups: [...new Set(options.flatMap(option => option.group && option.groupOptional ? [option.group] : []))],
    };
}

/** The modules with the draft's BGG IDs and groups written onto them. */
export function applyModuleSettingsDraft(options: readonly ScoreboardMode[], draft: ModuleSettingsDraft): ScoreboardMode[] {
    return options.map(option => {
        const { bggIds: _ids, group: _group, groupOptional: _optional, ...rest } = option;
        const ids = parseBggIds(draft.bggIds[option.id] ?? '');
        const group = (draft.groups[option.id] ?? '').trim();
        return {
            ...rest,
            ...(ids.length ? { bggIds: ids } : {}),
            ...(group ? { group } : {}),
            ...(group && draft.optionalGroups.includes(group) ? { groupOptional: true } : {}),
        };
    });
}

/** Names of the typed BGG IDs that this device knows, so a wrong number is easy to spot. */
function useKnownGameNames(ids: string[]) {
    const key = ids.join(',');
    const [names, setNames] = useState<Record<string, string>>({});
    useEffect(() => {
        let current = true;
        const list = key ? key.split(',') : [];
        if (!list.length) { setNames({}); return undefined; }
        db.bggGames.bulkGet(list).then(games => {
            if (!current) return;
            setNames(Object.fromEntries(games.flatMap((game, index) => game?.name ? [[list[index], game.name]] : [])));
        }).catch(() => undefined);
        return () => { current = false; };
    }, [key]);
    return names;
}

const inputClass = 'w-full min-w-0 bg-app-bg-deep border border-surface-border rounded-lg p-2 text-txt-primary text-sm focus:border-brand-primary outline-none';

/** Settings for each module that are set rarely (groups of alternatives, BGG expansions), so they live in the game settings. */
const GameSettingsModuleExpansions: React.FC<Props> = ({ options, draft, onChange, t }) => {
    const listId = useId();
    const allIds = [...new Set(options.flatMap(option => parseBggIds(draft.bggIds[option.id] ?? '')))];
    const names = useKnownGameNames(allIds);
    if (!options.length) return null;
    const groupNames = [...new Set(options.map(option => (draft.groups[option.id] ?? '').trim()).filter(Boolean))];
    const toggleOptional = (group: string) => onChange({
        ...draft,
        optionalGroups: draft.optionalGroups.includes(group) ? draft.optionalGroups.filter(name => name !== group) : [...draft.optionalGroups, group],
    });
    return (
        <div className="flex items-start gap-3 bg-surface-bg p-3 rounded-xl border border-surface-border">
            <div className="p-2 bg-surface-hover rounded-lg text-txt-secondary shrink-0"><Layers size={24} /></div>
            <div className="flex-1 min-w-0">
                <h3 className="font-bold text-txt-primary text-sm">{t('modules_section')}</h3>
                <p className="text-xs text-txt-secondary mt-1 leading-relaxed whitespace-pre-wrap">{t('modules_desc')}</p>
                <datalist id={listId}>{groupNames.map(name => <option key={name} value={name} />)}</datalist>
                <div className="mt-3 space-y-3">
                    {options.map(option => {
                        const known = parseBggIds(draft.bggIds[option.id] ?? '').flatMap(id => names[id] ? [names[id]] : []);
                        return (
                            <div key={option.id}>
                                <span className="block text-xs font-bold text-txt-muted mb-1 truncate">{option.name}</span>
                                <div className="grid grid-cols-2 gap-2">
                                    <input type="text" list={listId} aria-label={`${option.name} ${t('modules_group_placeholder')}`}
                                        value={draft.groups[option.id] ?? ''}
                                        onChange={event => onChange({ ...draft, groups: { ...draft.groups, [option.id]: event.target.value } })}
                                        placeholder={t('modules_group_placeholder')} className={inputClass} />
                                    <input type="text" inputMode="numeric" aria-label={`${option.name} BGG ID`}
                                        value={draft.bggIds[option.id] ?? ''}
                                        onChange={event => onChange({ ...draft, bggIds: { ...draft.bggIds, [option.id]: event.target.value } })}
                                        placeholder={t('modules_placeholder')} className={`${inputClass} font-mono`} />
                                </div>
                                {known.length > 0 && <span className="block text-xs text-txt-muted mt-1 truncate">{known.join(' / ')}</span>}
                            </div>
                        );
                    })}
                </div>
                {groupNames.length > 0 && <div className="mt-3 space-y-1">
                    {groupNames.map(group => (
                        <label key={group} className="flex items-center gap-2 min-h-9 text-sm text-txt-secondary">
                            <input type="checkbox" checked={draft.optionalGroups.includes(group)} onChange={() => toggleOptional(group)}
                                className="w-4 h-4 accent-brand-primary" />
                            <span className="truncate">{t('modules_group_optional').replace('{group}', group)}</span>
                        </label>
                    ))}
                </div>}
            </div>
        </div>
    );
};

export default GameSettingsModuleExpansions;
