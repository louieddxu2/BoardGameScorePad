import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';
import { placeMenu } from '../../utils/menuPlacement';
import UpwardSelectMenu, { type UpwardSelectMenuOption } from './UpwardSelectMenu';

interface Choices<T extends string> {
    options: UpwardSelectMenuOption<T>[];
    value: T;
    onChange: (next: T) => void;
    compact?: boolean;
    preferAbove?: boolean;
}

export default function AppSelect<T extends string>({ label, className, children, ...choices }: Choices<T> & {
    label: string;
    className: string;
    children?: ReactNode;
}) {
    const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
    const selected = choices.options.find(item => item.value === choices.value);
    return <>
        <button type="button" aria-expanded={!!trigger} aria-label={label + ' ' + (selected?.label ?? '')}
            className={'flex items-center min-w-0 ' + className}
            onClick={event => { event.stopPropagation(); setTrigger(event.currentTarget); }}>
            {children ?? <>
                <span className="flex-1 truncate text-left">{selected?.label ?? label}</span>
                <ChevronDown size={14} className="shrink-0" />
            </>}
        </button>
        {trigger && <ChoiceMenu {...choices} trigger={trigger} onClose={() => setTrigger(null)} />}
    </>;
}

export function ChoiceMenu<T extends string>({ trigger, options, value, onChange, onClose, compact, preferAbove }: Choices<T> & {
    trigger: HTMLButtonElement;
    onClose: () => void;
}) {
    // Register on the open transition, after StrictMode has replayed mount effects.
    // Otherwise its simulated unmount navigates back into the parent search panel.
    const [mounted, setMounted] = useState(false);
    useLayoutEffect(() => setMounted(true), []);
    const { zIndex, order } = useModalBackHandler(mounted, onClose, 'app-select', { immediate: true });
    const selectedIndex = Math.max(0, options.findIndex(item => item.value === value));
    const list = useRef<HTMLDivElement>(null);
    const count = options.length;
    const measure = () => {
        const rect = trigger.getBoundingClientRect();
        const anchor = placeMenu(rect, count, { width: window.innerWidth, height: window.innerHeight });
        if (preferAbove && rect.top >= 132) {
            anchor.top = undefined;
            anchor.maxHeight = Math.min(320, rect.top - 16);
        }
        if (!compact) return anchor;
        const width = Math.min(anchor.width, Math.max(84, rect.width + 40));
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
        return { ...anchor, width, left };
    };
    const [anchor, setAnchor] = useState(measure);
    useLayoutEffect(() => {
        const reposition = () => setAnchor(measure());
        const selected = list.current?.querySelectorAll('button')[selectedIndex];
        selected?.focus({ preventScroll: true });
        selected?.scrollIntoView?.({ block: 'nearest' });
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                onClose();
                return;
            }
            const buttons = list.current?.querySelectorAll('button');
            if (!buttons?.length) return;
            const index = Array.from(buttons).findIndex(button => button === document.activeElement);
            const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
                : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
            if (next === null) return;
            event.preventDefault();
            event.stopPropagation();
            buttons[(next + buttons.length) % buttons.length].focus();
        };
        const panel = trigger.closest('[role="dialog"]');
        const observer = panel && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : null;
        if (panel) observer?.observe(panel);
        panel?.addEventListener('scroll', reposition, true);
        window.addEventListener('resize', reposition);
        document.addEventListener('keydown', handleKey, true);
        return () => {
            observer?.disconnect();
            panel?.removeEventListener('scroll', reposition, true);
            window.removeEventListener('resize', reposition);
            document.removeEventListener('keydown', handleKey, true);
            trigger.focus({ preventScroll: true });
        };
    }, [trigger, count, selectedIndex, compact, preferAbove]);
    // The modal stack assigns its order after mount. Keep the first frame above the panel too.
    const panel = trigger.closest('[role="dialog"]')?.parentElement;
    const layer = order ? zIndex : Math.max(zIndex, Number(panel?.style.zIndex || 0) + 1);
    return createPortal(<UpwardSelectMenu anchor={anchor} listRef={list} zIndex={layer}
        options={options} selectedValue={value} onClose={onClose}
        onSelect={next => { onClose(); onChange(next); }} />, document.body);
}
