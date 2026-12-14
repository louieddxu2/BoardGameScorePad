import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';

interface LayerProps {
    zIndex: number;
    onClose: () => void;
    covered?: number;
    floating?: boolean;
    children: ReactNode;
}

/** A floating child panel leaves the underlying panel visible without a second dimmer. */
export function BottomPanelLayer({ zIndex, onClose, covered, floating, children }: LayerProps) {
    return createPortal(
        <div className={`fixed inset-0 flex items-end justify-center ${floating ? 'safe-area-screen-padding-6' : 'bg-modal-backdrop/[var(--modal-backdrop-opacity)]'}`}
            style={{ zIndex, paddingBottom: covered }}
            onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
            {children}
        </div>,
        document.body,
    );
}

interface Props {
    /** Unique name for the Back button's modal stack. */
    id: string;
    title: string;
    closeLabel: string | undefined;
    onClose: () => void;
    /** Stays in view below the scrolling content. */
    footer?: ReactNode;
    /** The scrolling content box. */
    scrollRef?: RefObject<HTMLDivElement>;
    children: ReactNode;
}

/** Scrolls the box so a block (the field being typed in, with its buttons) is fully visible. */
const revealIn = (box: HTMLElement, block: HTMLElement) => {
    const top = block.offsetTop - 8;
    const bottom = block.offsetTop + block.offsetHeight + 8 - box.clientHeight;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop) box.scrollTop = Math.min(bottom, top);
};

/**
 * A panel from the bottom of the screen; render it only while it is open. Back, a tap outside and the close
 * button close it. It stays above an on-screen keyboard, with the focused `data-reveal` block in view.
 */
export default function BottomPanel({ id, title, closeLabel, onClose, footer, scrollRef, children }: Props) {
    const ownRef = useRef<HTMLDivElement>(null);
    const boxRef = scrollRef ?? ownRef;
    const { zIndex } = useModalBackHandler(true, () => {
        // Back does not take the focus away as a tap does, so a field still being typed in is left first.
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && boxRef.current?.contains(focused)) focused.blur();
        onClose();
    }, id);
    const focusedBlock = useRef<HTMLElement | null>(null);
    /** The part of the window above an on-screen keyboard: its height, and how much of the window's bottom it covers. */
    const [visible, setVisible] = useState<{ height: number; covered: number }>();

    useEffect(() => {
        const viewport = window.visualViewport;
        if (!viewport) return;
        let frame = 0;
        const update = () => {
            setVisible({ height: viewport.height, covered: Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) });
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                if (boxRef.current && focusedBlock.current?.isConnected) revealIn(boxRef.current, focusedBlock.current);
            });
        };
        update();
        viewport.addEventListener('resize', update);
        return () => {
            cancelAnimationFrame(frame);
            viewport.removeEventListener('resize', update);
        };
    }, [boxRef]);

    return (
        <BottomPanelLayer zIndex={zIndex} covered={visible?.covered} onClose={onClose}>
            <div role="dialog" aria-label={title}
                className="w-full max-w-lg flex flex-col overflow-hidden rounded-t-2xl border border-surface-border bg-modal-bg-elevated shadow-xl"
                style={{
                    maxHeight: visible ? Math.max(240, Math.min(visible.height * 0.85, visible.height - 24)) : '85vh',
                    paddingBottom: visible?.covered ? undefined : 'var(--app-safe-area-bottom)',
                }}>
                <div className="modal-header">
                    <h2 className="modal-title">{title}</h2>
                    {closeLabel && <button type="button" aria-label={closeLabel} onClick={onClose}
                        className="-my-2 -mr-2 w-10 h-10 flex items-center justify-center text-txt-muted hover:text-txt-primary transition-colors">
                        <X size={20} />
                    </button>}
                </div>
                <div ref={boxRef} data-drag-scroll className="relative flex-1 min-h-0 overflow-auto px-3 pt-2 pb-3"
                    onFocus={event => {
                        const block = (event.target as HTMLElement).closest<HTMLElement>('[data-reveal]');
                        focusedBlock.current = block;
                        if (block && boxRef.current) revealIn(boxRef.current, block);
                    }}>
                    {children}
                </div>
                {footer && <div className="flex-none border-t border-surface-border px-4 py-2">{footer}</div>}
            </div>
        </BottomPanelLayer>
    );
}
