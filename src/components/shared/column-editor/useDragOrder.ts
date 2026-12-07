import { useRef, useState } from 'react';
import type React from 'react';

/** Room near the scroll box edges where a held row scrolls the list. */
const EDGE = 32;

/**
 * Reorders a short list by dragging a handle. Rows carry `data-drag-id`; while a handle is held the
 * list shows the order under the finger, and the new order is handed over once on release.
 */
export function useDragOrder(ids: readonly string[], onDrop: (order: string[]) => void | Promise<unknown>) {
    const [order, setOrder] = useState<string[] | null>(null);
    const drag = useRef<{ id: string; order: string[] } | null>(null);

    const end = async (commit: boolean) => {
        const current = drag.current;
        drag.current = null;
        if (commit && current && current.order.some((id, index) => id !== ids[index])) await onDrop(current.order);
        setOrder(null);
    };

    const handleProps = (id: string) => ({
        'data-drag-handle': true,
        style: { touchAction: 'none' } as React.CSSProperties,
        onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
            if (event.button > 0 || ids.length < 2) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            drag.current = { id, order: [...ids] };
            setOrder(drag.current.order);
        },
        onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
            const current = drag.current;
            if (!current) return;
            const list = event.currentTarget.closest<HTMLElement>('[data-drag-list]');
            if (!list) return;
            const box = list.closest<HTMLElement>('[data-drag-scroll]');
            if (box) {
                const { top, bottom } = box.getBoundingClientRect();
                if (event.clientY < top + EDGE) box.scrollTop -= 8;
                else if (event.clientY > bottom - EDGE) box.scrollTop += 8;
            }
            // The held row goes before the first other row whose middle is below the finger.
            const others = [...list.querySelectorAll<HTMLElement>('[data-drag-id]')].filter(row => row.dataset.dragId !== current.id);
            const index = others.filter(row => {
                const rect = row.getBoundingClientRect();
                return rect.top + rect.height / 2 < event.clientY;
            }).length;
            const rest = current.order.filter(item => item !== current.id);
            const next = [...rest.slice(0, index), current.id, ...rest.slice(index)];
            if (next.some((item, position) => item !== current.order[position])) {
                current.order = next;
                setOrder(next);
            }
        },
        onPointerUp: () => { void end(true); },
        onPointerCancel: () => { void end(false); },
    });

    return { order: order ?? ids, dragging: drag.current?.id, handleProps };
}
