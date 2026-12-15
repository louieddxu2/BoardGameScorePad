import { useState } from 'react';
import { Bot } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { useSessionTranslation } from '../i18n/session';

export function useSoloOpponents(key: string | undefined, limit: number) {
    const saved = useLiveQuery(async () => {
        if (!key || typeof indexedDB === 'undefined') return;
        const prefs = await db.templatePrefs.get(key);
        return { key, count: prefs?.lastSoloOpponentCount ?? 0 };
    }, [key]);
    const [manual, setManual] = useState<{ key?: string; count: number }>();
    const count = manual && manual.key === key ? manual.count
        : saved && saved.key === key ? saved.count : 0;
    return {
        count: Math.min(count, limit),
        limit,
        onChange: (value: number) => setManual({ key, count: value }),
    };
}

export function VirtualOpponentCount({ count, limit, onChange }: ReturnType<typeof useSoloOpponents>) {
    const { t } = useSessionTranslation();
    const label = t('virtual_opponents');
    const color = count ? 'bg-brand-primary/10 text-brand-primary border-brand-primary/30'
        : 'bg-surface-bg text-txt-secondary border-surface-border hover:bg-surface-alt';
    return (
        <label title={label} className={'relative flex flex-col items-center justify-center h-9 flex-1 rounded-lg border focus-within:ring-2 active:scale-95 ' + color}>
            <Bot size={16} aria-hidden />
            <span className="text-xs font-bold leading-3">{count}</span>
            <select aria-label={label} value={count} onChange={event => onChange(Number(event.target.value))}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer">
                <optgroup label={label}>
                    {Array.from({ length: limit + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
                </optgroup>
            </select>
        </label>
    );
}
