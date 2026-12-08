import React, { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { db } from '../../db';
import type { ScoreboardMode } from '../../types';
import { parseBggIds } from '../../utils/scoreboardModes';

interface Props {
    options: readonly ScoreboardMode[];
    /** What is typed for each module, by module ID. */
    values: Record<string, string>;
    onChange: (modeId: string, text: string) => void;
    t: (key: 'modules_section' | 'modules_desc' | 'modules_placeholder') => string;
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

/** Which published BGG expansion each module stands for; set rarely, so it lives in the game settings. */
const GameSettingsModuleExpansions: React.FC<Props> = ({ options, values, onChange, t }) => {
    const allIds = [...new Set(options.flatMap(option => parseBggIds(values[option.id] ?? '')))];
    const names = useKnownGameNames(allIds);
    if (!options.length) return null;
    return (
        <div className="flex items-start gap-3 bg-surface-bg p-3 rounded-xl border border-surface-border">
            <div className="p-2 bg-surface-hover rounded-lg text-txt-secondary shrink-0"><Layers size={24} /></div>
            <div className="flex-1 min-w-0">
                <h3 className="font-bold text-txt-primary text-sm">{t('modules_section')}</h3>
                <p className="text-xs text-txt-secondary mt-1 leading-relaxed">{t('modules_desc')}</p>
                <div className="mt-3 space-y-3">
                    {options.map(option => {
                        const known = parseBggIds(values[option.id] ?? '').flatMap(id => names[id] ? [names[id]] : []);
                        return (
                            <label key={option.id} className="block">
                                <span className="block text-xs font-bold text-txt-muted mb-1 truncate">{option.name}</span>
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={values[option.id] ?? ''}
                                    onChange={event => onChange(option.id, event.target.value)}
                                    placeholder={t('modules_placeholder')}
                                    className="w-full bg-app-bg-deep border border-surface-border rounded-lg p-2 text-txt-primary font-mono text-sm focus:border-brand-primary outline-none"
                                />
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
