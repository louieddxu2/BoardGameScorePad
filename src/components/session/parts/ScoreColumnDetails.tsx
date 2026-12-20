import type { ScoreColumn } from '../../../types';
import { getLookupRate } from '../../../utils/lookupSummary';
import { getPerCount } from '../../../utils/scoreColumnFormula';
import LookupRateLabel from './LookupRateLabel';
import { getScoringKindIcon } from './ScoringKindIcon';

/** The small lines under an item name, shared by the score grid and its screenshot. */
export default function ScoreColumnDetails({ col, notScored }: { col: ScoreColumn; notScored?: string }) {
    return (
        <>
            {notScored && (
                <span className="mt-1 text-[10px] leading-tight text-txt-secondary text-center break-words">
                    {notScored}
                </span>
            )}
            {(col.isScoring || col.unit) && !col.isAuto && (
                <div className="text-[10px] text-txt-muted mt-1 flex flex-col items-center justify-center w-full leading-none">
                    {renderUnit(col)}
                </div>
            )}
        </>
    );
}

function renderUnit(col: ScoreColumn) {
    if (col.formula.includes('a1×a2') && col.subUnits) return <div className="flex items-center justify-center gap-0.5 flex-wrap w-full"><span>{col.subUnits[0]}</span><span className="text-txt-muted text-[11px] mx-0.5">×</span><span>{col.subUnits[1]}</span></div>;
    const kindIcon = getScoringKindIcon(col);
    if (kindIcon) return <div data-scoring-kind className="flex items-center justify-center gap-1 flex-wrap w-full">{kindIcon}{col.unit && <span className="text-[11px] break-words text-center">{col.unit}</span>}</div>;
    if (getPerCount(col) !== 1) return <LookupRateLabel rate={{ per: getPerCount(col), points: col.constants?.c1 ?? 1 }} unit={col.unit} />;
    if (col.formula?.includes('×c1')) return <div className="flex items-center justify-center gap-0.5 flex-wrap w-full"><span className="break-words text-center">{col.unit}</span><span className="text-txt-muted text-[11px] mx-0.5">×</span><span className="text-brand-primary font-bold font-mono">{col.constants?.c1 ?? 1}</span></div>;
    if (col.formula?.startsWith('f1(')) {
        const rate = getLookupRate(col.f1 ?? col.functions?.f1);
        if (rate || col.unit) return <LookupRateLabel rate={rate} unit={col.unit} />;
    }
    if (col.unit) return <span className="text-[11px] break-words w-full text-center">{col.unit}</span>;
    return null;
}
