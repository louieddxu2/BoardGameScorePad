import type { ScoreboardMode } from '../../../types';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';

interface Props {
    options: readonly ScoreboardMode[];
    selected: readonly string[];
    preview: boolean;
    /** The selection has conflicting rules and this play still uses the previous one. */
    pending?: boolean;
    readOnly: boolean;
    bottom: string;
    onSelect: (id: string) => void;
}

export default function ScoreboardModeBar({ options, selected, preview, pending = false, readOnly, bottom, onSelect }: Props) {
    const t = useScoreboardModesTranslation();
    return (
        <div role="group" aria-label={t(preview ? 'preview' : 'select')}
            className="absolute inset-x-0 z-30 h-10 flex items-center gap-2 overflow-x-auto no-scrollbar bg-black px-2 text-txt-on-color border-t border-white/20 touch-pan-x"
            style={{ bottom }}>
            {preview && <span className="shrink-0 text-xs">{t('preview')}</span>}
            {pending && <span className="shrink-0 text-xs text-status-warning">{t('pending')}</span>}
            {[{ id: '', name: t('original') }, ...options].map(option => {
                const active = option.id ? selected.includes(option.id) : selected.length === 0;
                return <button type="button" key={option.id} aria-pressed={active} disabled={readOnly}
                    onClick={() => onSelect(option.id)}
                    className={`shrink-0 rounded-lg border px-3 min-h-8 text-sm ${active ? 'border-white bg-white text-black font-bold' : 'border-white/30'}`}>
                    {option.name}
                </button>;
            })}
        </div>
    );
}
