import type { LookupRate } from '../../../utils/lookupSummary';
import { useSessionTranslation } from '../../../i18n/session';

/** The rate a lookup table works out to, such as "每 5元 1 分", under the item name. */
export default function LookupRateLabel({ rate, unit }: { rate: LookupRate; unit?: string }) {
    const { t } = useSessionTranslation();
    return (
        <span className="flex flex-col items-center w-full text-[11px] leading-tight text-center break-words">
            <span>{t('lookup_rate', { per: String(rate.per), points: String(rate.points), unit: unit ?? '' }).trim()}</span>
            {rate.max !== undefined && <span>{t('lookup_rate_max', { max: String(rate.max) })}</span>}
        </span>
    );
}
