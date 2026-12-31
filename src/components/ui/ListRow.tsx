import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { GripVertical } from 'lucide-react';

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type' | 'aria-label'>;

interface RowProps {
    /** `RowHandle` in a list that can be reordered; `null` keeps its column free so the row lines up with the others. */
    handle?: ReactNode;
    /** The checkbox or fold arrow, in a fixed first column. */
    lead: ReactNode;
    children: ReactNode;
    /** `RowTag` and `RowIcon`, in that order; their fixed widths line the columns up between rows. */
    actions?: ReactNode;
    /** The row is being dragged. */
    lifted?: boolean;
}

/** The place in the list where the row being dragged will land; the row itself floats above it. */
export const DROP_SLOT = 'relative z-10 rounded-lg outline-dashed outline-2 -outline-offset-2 outline-brand-primary bg-brand-primary/10';
/** The dragged row, lifted off the list. */
export const LIFTED = 'bg-surface-alt shadow-lg ring-1 ring-brand-primary';

/**
 * One line of an editable list: its drag handle and what is chosen on the left, the content, and its actions
 * on the right, away from the handle.
 */
export function ListRow({ handle, lead, children, actions, lifted = false }: RowProps) {
    return (
        <div data-reveal className={`flex min-h-11 items-center gap-1 rounded-lg ${lifted ? LIFTED : ''}`}>
            {handle !== undefined && <span className="shrink-0 w-7 flex justify-center">{handle}</span>}
            <span className="shrink-0 w-8 flex justify-center">{lead}</span>
            <div className="flex flex-1 min-w-0 items-center gap-1">{children}</div>
            {actions}
        </div>
    );
}

const TAG_TONES = {
    quiet: 'border-dashed border-surface-border text-txt-muted',
    on: 'border-brand-primary bg-brand-primary text-txt-on-color font-bold',
};

/** A small worded button in a row's first action column. */
export function RowTag({ tone = 'quiet', children, ...button }: ButtonProps & { tone?: keyof typeof TAG_TONES }) {
    return (
        <button type="button" {...button}
            className={`shrink-0 w-12 flex items-center justify-center gap-0.5 rounded border py-1 text-[11px] disabled:opacity-50 ${TAG_TONES[tone]}`}>
            {children}
        </button>
    );
}

/** An icon or very short word in a row's second action column; its label says what it does. */
export function RowIcon({ label, children, ...button }: ButtonProps & { label: string }) {
    return (
        <button type="button" {...button} aria-label={label} title={label}
            className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-[11px] text-txt-muted hover:text-status-danger disabled:opacity-50">
            {children}
        </button>
    );
}

/** The drag handle, first in a row; spread a `useDragOrder` handle into it. */
export function RowHandle({ label, ...handle }: Omit<HTMLAttributes<HTMLSpanElement>, 'className' | 'children'> & { label: string }) {
    return (
        <span {...handle} role="button" aria-label={label} title={label}
            className="shrink-0 w-7 h-9 flex items-center justify-center text-txt-muted cursor-grab">
            <GripVertical size={16} />
        </span>
    );
}
