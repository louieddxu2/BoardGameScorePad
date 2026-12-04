import { useEffect, useRef } from 'react';
import type { ModeColumnLabel } from '../../../i18n/scoreboard_modes';

export default function ScoreColumnModeLabel({ label, active }: { label: ModeColumnLabel; active: boolean }) {
    const textRef = useRef<HTMLSpanElement>(null);

    useEffect(() => {
        const text = textRef.current;
        if (!active || !text?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
        const overflow = text.scrollWidth - text.clientWidth;
        if (overflow <= 0) return;

        const startDelay = 400;
        const slideDuration = Math.max(300, overflow * 35);
        const endDelay = 650;
        const returnDuration = 250;
        const duration = startDelay + slideDuration + endDelay + returnDuration;
        const start = 'translateX(0)';
        const end = `translateX(-${overflow}px)`;
        const animation = text.animate([
            { transform: start, offset: 0 },
            { transform: start, offset: startDelay / duration },
            { transform: end, offset: (startDelay + slideDuration) / duration },
            { transform: end, offset: (duration - returnDuration) / duration },
            { transform: start, offset: 1 },
        ], duration);

        // Let the text travel past its own edge while the outer span still clips it.
        text.style.overflow = 'visible';
        const restoreEllipsis = () => text.style.removeProperty('overflow');
        animation.onfinish = restoreEllipsis;
        return () => {
            animation.cancel();
            restoreEllipsis();
        };
    }, [active, label.name]);

    return (
        // Reclaim 12px of the header padding. The 70px minimum row leaves room for six 10px full-width glyphs.
        <span className={`-mx-1.5 mb-0.5 block self-stretch overflow-hidden text-[10px] leading-tight ${label.warning ? 'font-bold text-status-warning' : 'text-txt-secondary'}`}
            title={label.description}>
            <span ref={textRef} className="mx-auto block w-max max-w-full truncate">{label.name}</span>
        </span>
    );
}
