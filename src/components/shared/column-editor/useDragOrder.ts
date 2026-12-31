import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';

/** Room near the scroll box edges where a held row scrolls the list. */
const EDGE = 32;
/** Pixels scrolled per frame while the finger rests in an edge zone. */
const SPEED = 8;
/**
 * How far the finger must move toward an edge, from where it pressed, before that edge scrolls.
 * A row already sitting in an edge zone would otherwise start scrolling on the slightest jitter.
 */
const SLOP = 12;
/** How long the other rows take to slide out of the way, in milliseconds. */
const SLIDE = 160;

type Drag = {
    id: string; order: string[]; list: HTMLElement; startY: number; y: number; frame: number | null;
    /** The held row's place in the list, the part of it that follows the finger, and where the finger holds it. */
    slot: HTMLElement; held?: HTMLElement; grip: number;
    /** Where each row last stood within the list, and the slides still running. */
    tops: Map<string, number>; slides: Animation[];
};

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[data-drag-id]')];

/** Keeps the held row under the finger while its place in the list moves. */
const follow = ({ held, slot, y, grip }: Drag) => {
    if (held) held.style.transform = `translateY(${y - grip - slot.getBoundingClientRect().top}px)`;
};

/** Slides the other rows from where they last stood to where the new order puts them. */
const slideRows = (current: Drag) => {
    current.slides.forEach(slide => slide.cancel());
    current.slides = [];
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const origin = current.list.getBoundingClientRect().top;
    const tops = new Map<string, number>();
    const rows = rowsOf(current.list);
    for (const row of rows) tops.set(row.dataset.dragId!, row.getBoundingClientRect().top - origin);
    for (const row of rows) {
        const id = row.dataset.dragId!;
        const from = current.tops.get(id);
        const moved = from === undefined ? 0 : from - tops.get(id)!;
        if (still || !moved || id === current.id) continue;
        const slide = row.animate?.([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: SLIDE, easing: 'ease-out' });
        if (slide) current.slides.push(slide);
    }
    current.tops = tops;
};

/**
 * Reorders a short list by dragging a handle. Rows carry `data-drag-id`; while a handle is held its row's
 * first child follows the finger, the row itself marks where it will land and the others slide out of the
 * way. The new order is handed over once on release. Holding
 * the finger near the top or bottom of the `data-drag-scroll` box keeps scrolling it, once the finger
 * has moved toward that edge.
 */
export function useDragOrder(ids: readonly string[], onDrop: (order: string[], moved: string) => void | Promise<unknown>) {
    const [order, setOrder] = useState<string[] | null>(null);
    const drag = useRef<Drag | null>(null);

    const stopScrolling = (current: Drag) => {
        if (current.frame !== null) cancelAnimationFrame(current.frame);
        current.frame = null;
    };

    useEffect(() => () => { if (drag.current) stopScrolling(drag.current); }, []);

    // Runs after every render of a drag: a new order, or a group folded as its row was picked up.
    useLayoutEffect(() => {
        const current = drag.current;
        if (!current) return;
        slideRows(current);
        follow(current);
    });

    // The held row goes before the first other row whose middle is below the finger. Rows that left the
    // list once the drag began (a group folded to move as one row) leave the order too.
    const place = (current: Drag) => {
        const others = rowsOf(current.list).filter(row => row.dataset.dragId !== current.id);
        const shown = new Set(others.map(row => row.dataset.dragId));
        const index = others.filter(row => {
            const rect = row.getBoundingClientRect();
            return rect.top + rect.height / 2 < current.y;
        }).length;
        const rest = current.order.filter(item => item !== current.id && shown.has(item));
        const next = [...rest.slice(0, index), current.id, ...rest.slice(index)];
        if (next.some((item, position) => item !== current.order[position])) {
            current.order = next;
            setOrder(next);
        }
    };

    /** Scroll step for the finger's position: negative near the top, positive near the bottom. */
    const edgeStep = (current: Drag) => {
        const box = current.list.closest<HTMLElement>('[data-drag-scroll]');
        if (!box) return { box, step: 0 };
        const { top, bottom } = box.getBoundingClientRect();
        const moved = current.y - current.startY;
        const step = current.y < top + EDGE && moved < -SLOP ? -SPEED
            : current.y > bottom - EDGE && moved > SLOP ? SPEED : 0;
        return { box, step };
    };

    const scrollFrame = () => {
        const current = drag.current;
        if (!current) return;
        const { box, step } = edgeStep(current);
        const before = box?.scrollTop ?? 0;
        if (box && step) box.scrollTop += step;
        if (!box || !step || box.scrollTop === before) { current.frame = null; return; }
        place(current);
        follow(current);
        current.frame = requestAnimationFrame(scrollFrame);
    };

    const end = async (commit: boolean) => {
        const current = drag.current;
        drag.current = null;
        if (current) {
            stopScrolling(current);
            if (current.held) current.held.style.transform = '';
        }
        if (commit && current && current.order.some((id, index) => id !== ids[index])) await onDrop(current.order, current.id);
        setOrder(null);
    };

    const handleProps = (id: string) => ({
        'data-drag-handle': true,
        style: { touchAction: 'none' } as React.CSSProperties,
        onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
            if (event.button > 0 || ids.length < 2) return;
            const list = event.currentTarget.closest<HTMLElement>('[data-drag-list]');
            const slot = event.currentTarget.closest<HTMLElement>('[data-drag-id]');
            if (!list || !slot) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            const origin = list.getBoundingClientRect().top;
            drag.current = {
                id, order: [...ids], list, startY: event.clientY, y: event.clientY, frame: null,
                slot, held: slot.firstElementChild instanceof HTMLElement ? slot.firstElementChild : undefined,
                grip: event.clientY - slot.getBoundingClientRect().top, slides: [],
                tops: new Map(rowsOf(list).map(row => [row.dataset.dragId!, row.getBoundingClientRect().top - origin])),
            };
            setOrder(drag.current.order);
        },
        onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
            const current = drag.current;
            if (!current) return;
            current.y = event.clientY;
            place(current);
            follow(current);
            if (current.frame === null && edgeStep(current).step) current.frame = requestAnimationFrame(scrollFrame);
        },
        onPointerUp: () => { void end(true); },
        onPointerCancel: () => { void end(false); },
    });

    return { order: order ?? ids, dragging: drag.current?.id, handleProps };
}
