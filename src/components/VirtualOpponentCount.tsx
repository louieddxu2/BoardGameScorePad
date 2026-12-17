import { MAX_SOLO_OPPONENTS, soloOpponentCount } from '../utils/playerSeats';
import AppSelect from './shared/AppSelect';
import { useState } from 'react';
import { Bot } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { loadTemplatePreference } from '../services/templatePreferences';
import { useSessionTranslation } from '../i18n/session';

export function useSoloOpponents(key: string | undefined) {
    const saved = useLiveQuery(async () => {
        if (!key || typeof indexedDB === 'undefined') return;
        return { key, count: (await loadTemplatePreference(key)).lastSoloOpponentCount ?? 0 };
    }, [key]);
    const [manual, setManual] = useState<{ key?: string; count: number }>();
    const count = manual && manual.key === key ? manual.count
        : saved && saved.key === key ? saved.count : undefined;
    return {
        count: soloOpponentCount(count),
        // Undefined lets launch resolve a pending read. An explicit zero must win.
        launchCount: count,
        limit: MAX_SOLO_OPPONENTS,
        onChange: (value: number) => setManual({ key, count: value }),
    };
}

export function VirtualOpponentCount({ count, limit, onChange }: ReturnType<typeof useSoloOpponents>) {
    const { t } = useSessionTranslation();
    const label = t('virtual_opponents');
    const color = count ? 'bg-brand-primary/10 text-brand-primary border-brand-primary/30'
        : 'bg-surface-bg text-txt-secondary border-surface-border hover:bg-surface-alt';
    return (
        <AppSelect compact preferAbove label={label} value={String(count)}
            options={Array.from({ length: limit + 1 }, (_, n) => ({ value: String(n), label: String(n) }))}
            onChange={value => onChange(Number(value))}
             className={'relative flex flex-col items-center justify-center h-9 flex-1 rounded-lg border focus-within:ring-2 active:scale-95 ' + color}>
            <Bot size={16} aria-hidden />
            <span className="text-xs font-bold leading-3">{count}</span>
        </AppSelect>
    );
}
