import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { GripVertical } from 'lucide-react';

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type' | 'aria-label'>;

interface RowProps {
    /** The checkbox or fold arrow, in a fixed first column. */
    lead: ReactNode;
    children: ReactNode;
    /** `RowTag`, `RowIcon` and `RowHandle`, in that order; their fixed widths line the columns up between rows. */
    actions?: ReactNode;
    /** The row is being dragged. */
    lifted?: boolean;
}

/** One line of an editable list: what is chosen on the left, the content, and its actions on the right. */
export function ListRow({ lead, children, actions, lifted = false }: RowProps) {
    return (
        <div data-reveal className={`flex min-h-11 items-center gap-1 rounded-lg ${lifted ? 'bg-surface-alt shadow' : ''}`}>
            <span className="shrink-0 w-8 flex justify-center">{lead}</span>
            <div className="flex flex-1 min-w-0 items-center gap-1">{children}</div>
            {actions}
        </div>
    );
}

const TAG_TONES = {
    quiet: 'border-dashed border-surface-border text-txt-muted',
    accent: 'border-brand-primary text-brand-primary font-bold',
    on: 'border-brand-primary bg-brand-primary text-txt-on-color font-bold',
};

/** A small worded button in a row's first action column. */
export function RowTag({ tone = 'quiet', children, ...button }: ButtonProps & { tone?: keyof typeof TAG_TONES; 'aria-label'?: string }) {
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

/** The drag handle, last in a row; spread a `useDragOrder` handle into it. */
export function RowHandle({ label, ...handle }: Omit<HTMLAttributes<HTMLSpanElement>, 'className' | 'children'> & { label: string }) {
    return (
        <span {...handle} role="button" aria-label={label} title={label}
            className="shrink-0 w-7 h-9 flex items-center justify-center text-txt-muted cursor-grab">
            <GripVertical size={16} />
        </span>
    );
}
