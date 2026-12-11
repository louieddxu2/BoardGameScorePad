import React, { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { db } from '../../db';
import type { ScoreboardMode } from '../../types';
import { parseBggIds } from '../../utils/scoreboardModes';

export interface ModuleSettingsDraft {
    /** What is typed for each module, by module ID. */
    bggIds: Record<string, string>;
}

type Key = 'modules_section' | 'modules_desc' | 'modules_placeholder';

interface Props {
    options: readonly ScoreboardMode[];
    draft: ModuleSettingsDraft;
    onChange: (draft: ModuleSettingsDraft) => void;
    t: (key: Key) => string;
}

/** The draft for a board's modules, as the settings page edits it. */
export function createModuleSettingsDraft(options: readonly ScoreboardMode[]): ModuleSettingsDraft {
    return { bggIds: Object.fromEntries(options.map(option => [option.id, (option.bggIds ?? []).join(', ')])) };
}

/** The modules with the draft's BGG IDs written onto them; everything else about a module is kept. */
export function applyModuleSettingsDraft(options: readonly ScoreboardMode[], draft: ModuleSettingsDraft): ScoreboardMode[] {
    return options.map(option => {
        const { bggIds: _ids, ...rest } = option;
        const ids = parseBggIds(draft.bggIds[option.id] ?? '');
        return { ...rest, ...(ids.length ? { bggIds: ids } : {}) };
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

/** The expansion each module stands for; set rarely, so it lives in the game settings. */
const GameSettingsModuleExpansions: React.FC<Props> = ({ options, draft, onChange, t }) => {
    const allIds = [...new Set(options.flatMap(option => parseBggIds(draft.bggIds[option.id] ?? '')))];
    const names = useKnownGameNames(allIds);
    if (!options.length) return null;
    return (
        <div className="flex items-start gap-3 bg-surface-bg p-3 rounded-xl border border-surface-border">
            <div className="p-2 bg-surface-hover rounded-lg text-txt-secondary shrink-0"><Layers size={24} /></div>
            <div className="flex-1 min-w-0">
                <h3 className="font-bold text-txt-primary text-sm">{t('modules_section')}</h3>
                <p className="text-xs text-txt-secondary mt-1 leading-relaxed whitespace-pre-wrap">{t('modules_desc')}</p>
                <div className="mt-3 space-y-3">
                    {options.map(option => {
                        const known = parseBggIds(draft.bggIds[option.id] ?? '').flatMap(id => names[id] ? [names[id]] : []);
                        return (
                            <label key={option.id} className="block">
                                <span className="block text-xs font-bold text-txt-muted mb-1 truncate">{option.name}</span>
                                <input type="text" inputMode="numeric" aria-label={`${option.name} BGG ID`}
                                    value={draft.bggIds[option.id] ?? ''}
                                    onChange={event => onChange({ ...draft, bggIds: { ...draft.bggIds, [option.id]: event.target.value } })}
                                    placeholder={t('modules_placeholder')} className={`${inputClass} font-mono`} />
                                {known.length > 0 && <span className="block text-xs text-txt-muted mt-1 truncate">{known.join(' / ')}</span>}
                            </label>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

export default GameSettingsModuleExpansions;
