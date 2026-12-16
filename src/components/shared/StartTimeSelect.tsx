import AppSelect from './AppSelect';
import { useGameFlowTranslation } from '../../i18n/game_flow';

function units(count: number) {
    return Array.from({ length: count }, (_, i) => {
        const label = String(i).padStart(2, '0');
        return { value: label, label };
    });
}

const hours = units(24);
const minutes = units(60);

export default function StartTimeSelect({ value, onChange }: { value: string; onChange: (next: string) => void }) {
    const { t } = useGameFlowTranslation();
    const [hour, minute] = (value || '00:00').split(':');
    const part = 'flex-1 justify-center rounded hover:bg-surface-alt focus-visible:ring-2 self-stretch';
    return (
        <div role="group" aria-label={t('setup_time')}
            className="flex items-center w-full h-full text-txt-primary font-mono font-bold text-sm">
            <AppSelect compact label={t('setup_hour')} options={hours} value={hour}
                className={part} onChange={next => onChange(next + ':' + minute)}>{hour}</AppSelect>
            <span aria-hidden>:</span>
            <AppSelect compact label={t('setup_minute')} options={minutes} value={minute}
                className={part} onChange={next => onChange(hour + ':' + next)}>{minute}</AppSelect>
        </div>
    );
}
