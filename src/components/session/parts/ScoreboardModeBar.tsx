import type { MouseEvent } from 'react';
import type { ScoreboardMode } from '../../../types';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import { getBaseModeIds, sameModeSet } from '../../../utils/scoreboardModes';

interface Props {
    options: readonly ScoreboardMode[];
    selected: readonly string[];
    readOnly: boolean;
    /** The whole item table is shown instead of this play's rows. */
    showAll: boolean;
    onToggleShowAll: () => void;
    /** Visible width of the grid, so the row stays put while the player columns scroll sideways. */
    width?: number;
    onSelect: (id: string) => void;
}

/** Brings a tapped choice fully into view inside the row's own horizontal scroll. */
const revealChoice = (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    const row = button.parentElement;
    if (!row) return;
    const left = button.offsetLeft - 8;
    const right = button.offsetLeft + button.offsetWidth + 8 - row.clientWidth;
    if (left < row.scrollLeft) row.scrollLeft = left;
    else if (right > row.scrollLeft) row.scrollLeft = right;
};

/** The expansion choices, shown as a row of the score grid below its add/toolbox row. */
export default function ScoreboardModeBar({ options, selected, readOnly, showAll, onToggleShowAll, width, onSelect }: Props) {
    const t = useScoreboardModesTranslation();
    // "Base game" is the base setup: the expansions marked as part of it, or none.
    const isBase = sameModeSet(selected, getBaseModeIds(options));
    return (
        <div role="group" aria-label={t('select')}
            className="sticky left-0 z-10 flex min-h-12 items-center gap-2 overflow-x-auto no-scrollbar px-2 py-2 border-b border-[rgb(var(--c-grid-cell-border))] touch-pan-x"
            style={{ width: width ? `${width}px` : '100%', backgroundColor: 'rgb(var(--c-grid-cell-bg))' }}>
            {[{ id: '', name: t('original') }, ...options].map(option => {
                const active = !showAll && (option.id ? selected.includes(option.id) : isBase);
                return <button type="button" key={option.id} aria-pressed={active} disabled={readOnly}
                    onClick={event => { revealChoice(event); onSelect(option.id); }}
                    className={`shrink-0 rounded-lg border px-3 min-h-8 text-sm ${active
                        ? 'border-brand-primary bg-brand-primary text-txt-on-color font-bold'
                        : 'border-[rgb(var(--c-grid-cell-border))] text-txt-secondary'}`}>
                    {option.name}
                </button>;
            })}
            <button type="button" aria-pressed={showAll} onClick={event => { revealChoice(event); onToggleShowAll(); }}
                className={`shrink-0 ml-auto rounded-lg border border-dashed px-3 min-h-8 text-sm ${showAll
                    ? 'border-brand-primary bg-brand-primary text-txt-on-color font-bold'
                    : 'border-[rgb(var(--c-grid-cell-border))] text-txt-secondary'}`}>
                {t('showAll')}
            </button>
        </div>
    );
}
