import type { LookupRate } from '../../../utils/lookupSummary';
import { useSessionTranslation } from '../../../i18n/session';

/** How a lookup turns the entered amount into points: "5元 → 1分", or just "元 → 分". */
export default function LookupRateLabel({ rate, unit }: { rate?: LookupRate; unit?: string }) {
    const { t } = useSessionTranslation();
    const text = rate
        ? t('lookup_rate', { per: String(rate.per), points: String(rate.points), unit: unit ?? '' })
        : t('lookup_unit', { unit: unit ?? '' });
    return <span className="text-[11px] leading-tight w-full text-center break-words">{text}</span>;
}
