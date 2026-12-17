import { seatDisplayName } from '../../utils/playerSeats';
import { useMemo } from 'react';
import type { GameTemplate } from '../../types';
import { usePhotoTranslation } from '../../i18n/photoScoring';
import { formatDisplayNumber } from '../../utils/scoreDisplay';
import { calculateColumnScore } from '../../utils/scoring';
import { describeInput, existingInput, previewPhoto, type Reading } from './scoreInputs';
import type { Draft } from './PhotoScorePanel';

interface Props {
    draft: Draft;
    template: GameTemplate;
    selected: Reading[];
    disabled: boolean;
    onToggle: (reading: Reading) => void;
}

export default function ScoreReview({ draft, template, selected, disabled, onToggle }: Props) {
    const t = usePhotoTranslation();
    const { plan, before, agreed, unconfirmed } = draft;
    const readings = useMemo(() => [...agreed, ...unconfirmed], [agreed, unconfirmed]);
    const preview = useMemo(() => previewPhoto(plan, plan, before, before, template, readings), [draft, template, readings]);
    if (!preview) return null;
    return <>
        <p className="text-sm text-txt-secondary my-3">{t('reviewHint')}</p>
        {plan.cells.map(cell => {
            const { player, column } = cell;
            const row = readings.find(r => r.cell === cell);
            const candidate = preview.players[cell.seat - 1].scores[column.id];
            const display = cell.guide?.sumPrintedValues && row ? row.values.join(' + ') :
                candidate && describeInput(column, candidate);
            const score = candidate && formatDisplayNumber(calculateColumnScore(column, candidate.parts, undefined, candidate));
            const current = existingInput(cell, before);
            const owner = column.isShared ? t('shared') : seatDisplayName(player);
            return <label key={`${cell.seat}-${cell.field}`}
                className="flex items-center gap-3 min-h-12 py-2 border-b border-surface-border text-sm">
                <input type="checkbox" aria-label={`${owner} · ${column.name}`}
                    className="w-5 h-5 shrink-0 accent-brand-primary" disabled={!row || disabled}
                    checked={!!row && selected.includes(row)} onChange={() => row && onToggle(row)} />
                <span className="min-w-0 flex-1 break-words">
                    <span className="flex items-start gap-2">
                        <span className="flex-1">{owner} · {column.name}</span>
                        {row && <strong className="max-w-[45%] text-right tabular-nums">
                            {display || '∅'}{display !== score && <span className="text-brand-primary"> → {score}</span>}
                        </strong>}
                    </span>
                    <span className="block mt-0.5 text-xs text-txt-muted">{row ? row.evidence : t('unknown')}</span>
                    {row && current && <span className="block text-xs text-status-warning">
                        {t('current', { value: describeInput(column, player.scores[column.id]) || '∅' })}
                    </span>}
                    {row && unconfirmed.includes(row) && <span className="block text-xs text-status-warning">{t('unchecked')}</span>}
                </span>
            </label>;
        })}
    </>;
}
