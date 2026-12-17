import { MAX_SOLO_OPPONENTS, soloOpponentCount } from '../utils/playerSeats';
import AppSelect from './shared/AppSelect';
import { useState } from 'react';
import { Bot } from 'lucide-react';
import { useSessionTranslation } from '../i18n/session';

export function useSoloOpponents(key: string | undefined) {
    const [selection, setSelection] = useState({ key, count: 0 });
    // Keep the draft through human count changes, but discard it when switching games.
    if (selection.key !== key) setSelection({ key, count: 0 });
    return {
        count: selection.count,
        limit: MAX_SOLO_OPPONENTS,
        onChange: (value: number) => setSelection({ key, count: soloOpponentCount(value) }),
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
