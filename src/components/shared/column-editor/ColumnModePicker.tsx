import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pencil } from 'lucide-react';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import { normalizeModeIds, toggleMode } from '../../../utils/scoreboardModes';

export interface ColumnModeAssignment {
    options: ScoreboardMode[];
    requiredModeIds: string[];
}

/** A change to the expansion list itself, stored at once rather than with the row being edited. */
export type ModeOptionsChange =
    | { type: 'save'; options: ScoreboardMode[] }
    | { type: 'delete'; id: string };

interface Props {
    assignment: ColumnModeAssignment;
    /** One sentence on where the item shows with the current choice. */
    summary?: { message: string; warning?: boolean };
    open: boolean;
    onToggle: () => void;
    onChange: (assignment: ColumnModeAssignment) => void;
    /** Stores an expansion list change; resolves false when it could not be saved. */
    onOptionsChange?: (change: ModeOptionsChange) => Promise<boolean>;
    /** How many rows depend on an expansion, so deleting it can say what happens to them. */
    countRows?: (id: string) => number;
}

/** Room kept below the popup for the editor footer it opens from (its padding and button row). */
const FOOTER_SPACE = 96;

/** Scrolls the popup so a block (the field being typed in, with its buttons) is fully visible. */
const revealIn = (box: HTMLElement, block: HTMLElement) => {
    const top = block.offsetTop - 8;
    const bottom = block.offsetTop + block.offsetHeight + 8 - box.clientHeight;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop) box.scrollTop = Math.min(bottom, top);
};

const inputClass = 'w-full rounded border border-surface-border bg-modal-bg p-2';
const smallButton = 'p-2 rounded-lg border border-surface-border text-sm';

export default function ColumnModePicker({ assignment, summary, open, onToggle, onChange, onOptionsChange, countRows }: Props) {
    const t = useScoreboardModesTranslation();
    const [name, setName] = useState('');
    const [duplicate, setDuplicate] = useState(false);
    const [editing, setEditing] = useState<{ id: string; name: string; inBase: boolean; deleting: boolean }>();
    const [busy, setBusy] = useState(false);
    const { options, requiredModeIds } = assignment;
    const popupRef = useRef<HTMLDivElement>(null);
    const focusedBlock = useRef<HTMLElement | null>(null);
    const [visibleHeight, setVisibleHeight] = useState<number>();

    // An on-screen keyboard shrinks the visible area; keep the popup inside it and the active field in view.
    useEffect(() => {
        const viewport = window.visualViewport;
        if (!open || !viewport) return;
        let frame = 0;
        const update = () => {
            setVisibleHeight(viewport.height);
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                if (popupRef.current && focusedBlock.current?.isConnected) revealIn(popupRef.current, focusedBlock.current);
            });
        };
        update();
        viewport.addEventListener('resize', update);
        return () => {
            cancelAnimationFrame(frame);
            viewport.removeEventListener('resize', update);
        };
    }, [open]);

    const takenName = (value: string, exceptId?: string) => options.some(option => option.id !== exceptId && option.name === value);

    /** Stores the change first, so the list in the popup never shows an expansion the board does not have. */
    const commit = async (change: ModeOptionsChange, next: ColumnModeAssignment) => {
        if (busy) return false;
        setBusy(true);
        const saved = onOptionsChange ? await onOptionsChange(change) : true;
        setBusy(false);
        if (saved) onChange(next);
        return saved;
    };

    const addMode = async () => {
        const trimmed = name.trim();
        if (!trimmed) return;
        if (takenName(trimmed)) {
            setDuplicate(true);
            return;
        }
        const option = { id: generateId(), name: trimmed };
        const nextOptions = [...options, option];
        if (await commit({ type: 'save', options: nextOptions },
            { options: nextOptions, requiredModeIds: toggleMode(nextOptions, requiredModeIds, option.id) })) {
            setName('');
        }
    };

    const saveEdit = async () => {
        if (!editing) return;
        const trimmed = editing.name.trim();
        if (!trimmed) return;
        if (takenName(trimmed, editing.id)) {
            setDuplicate(true);
            return;
        }
        const nextOptions = options.map(option => {
            if (option.id !== editing.id) return option;
            const { inBase: _previous, ...rest } = option;
            return editing.inBase ? { ...rest, name: trimmed, inBase: true } : { ...rest, name: trimmed };
        });
        if (await commit({ type: 'save', options: nextOptions },
            { options: nextOptions, requiredModeIds: normalizeModeIds(nextOptions, requiredModeIds) })) setEditing(undefined);
    };

    /** Deletes the expansion with its items; to keep an item, move it back to the base game first. */
    const deleteMode = async (id: string) => {
        if (await commit({ type: 'delete', id },
            { options: options.filter(option => option.id !== id), requiredModeIds: requiredModeIds.filter(item => item !== id) })) {
            setEditing(undefined);
        }
    };

    /** Moves an expansion one place up or down; the order is the order of the bar below the grid. */
    const moveMode = (index: number, step: -1 | 1) => {
        const nextOptions = [...options];
        [nextOptions[index], nextOptions[index + step]] = [nextOptions[index + step], nextOptions[index]];
        return commit({ type: 'save', options: nextOptions },
            { options: nextOptions, requiredModeIds: normalizeModeIds(nextOptions, requiredModeIds) });
    };

    const renderEditor = (option: ScoreboardMode) => {
        if (!editing) return null;
        const rows = countRows?.(option.id) ?? 0;
        if (editing.deleting) return (
            <div className="flex flex-col gap-2 rounded-lg bg-surface-alt p-2 text-sm">
                <p>{t('deleteAsk', { name: option.name, count: String(rows) })}</p>
                <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => deleteMode(option.id)} className={`${smallButton} text-status-danger`}>{t('delete')}</button>
                    <button type="button" onClick={() => setEditing({ ...editing, deleting: false })} className={smallButton}>{t('cancel')}</button>
                </div>
            </div>
        );
        return (
            <div data-reveal className="flex flex-col gap-2 rounded-lg bg-surface-alt p-2">
                <input aria-label={t('name')} value={editing.name} maxLength={60} placeholder={t('name')}
                    onChange={event => { setEditing({ ...editing, name: event.target.value }); setDuplicate(false); }} className={inputClass} />
                {duplicate && <p role="alert" className="text-xs text-status-danger">{t('duplicateName')}</p>}
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={editing.inBase} onChange={event => setEditing({ ...editing, inBase: event.target.checked })} />
                    <span>{t('inBase')}</span>
                </label>
                <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy || !editing.name.trim()} onClick={saveEdit}
                        className={`${smallButton} text-brand-primary font-bold disabled:opacity-50`}>{t('save')}</button>
                    <button type="button" onClick={() => { setEditing(undefined); setDuplicate(false); }} className={smallButton}>{t('cancel')}</button>
                    <button type="button" disabled={busy} onClick={() => rows ? setEditing({ ...editing, deleting: true }) : deleteMode(option.id)}
                        className={`${smallButton} ml-auto text-status-danger`}>{t('delete')}</button>
                </div>
            </div>
        );
    };

    return (
        <div className="relative min-w-0">
            <button type="button" aria-expanded={open} onClick={onToggle}
                className="w-full h-full px-2 py-3 rounded-xl border border-surface-border text-txt-primary bg-modal-bg-elevated text-xs font-bold truncate"
                title={requiredModeIds.length ? options.filter(option => requiredModeIds.includes(option.id)).map(option => option.name).join(' + ') : t('original')}>
                {t('modes')}{requiredModeIds.length > 0 && ` (${requiredModeIds.length})`}
            </button>
            {open && (
                <div ref={popupRef} aria-label={t('modes')} role="group"
                    className="absolute left-0 bottom-full mb-2 w-[22rem] max-w-[calc(100vw-2rem)] z-30 overflow-auto rounded-xl border border-surface-border bg-modal-bg-elevated p-3 shadow-xl"
                    style={{ maxHeight: visibleHeight ? `min(70vh, ${Math.max(160, visibleHeight - FOOTER_SPACE)}px)` : '70vh' }}
                    onFocus={event => {
                        const block = (event.target as HTMLElement).closest<HTMLElement>('[data-reveal]');
                        focusedBlock.current = block;
                        if (block && popupRef.current) revealIn(popupRef.current, block);
                    }}>
                    <button type="button" aria-pressed={!requiredModeIds.length}
                        onClick={() => onChange({ options, requiredModeIds: [] })}
                        className="w-full text-left p-2 rounded-lg bg-surface-alt text-txt-primary">
                        {t('original')}
                    </button>
                    {options.length > 0 && <div className="mt-2">
                        {options.map((option, index) => editing?.id === option.id ? <div key={option.id} className="my-1">{renderEditor(option)}</div> : (
                            <div key={option.id} className="flex min-h-10 items-center gap-1">
                                <label className="flex flex-1 min-w-0 items-center gap-2 p-1 break-all text-sm">
                                    <input type="checkbox" checked={requiredModeIds.includes(option.id)}
                                        onChange={() => onChange({ options, requiredModeIds: toggleMode(options, requiredModeIds, option.id) })} />
                                    <span>{option.name}</span>
                                    {option.inBase && <span className="shrink-0 rounded border border-surface-border px-1 text-[10px] text-txt-muted">{t('baseTag')}</span>}
                                </label>
                                {onOptionsChange && options.length > 1 && ([[-1, 'moveUp', ChevronUp], [1, 'moveDown', ChevronDown]] as const).map(([step, key, Icon]) => (
                                    <button key={key} type="button" aria-label={t(key, { name: option.name })} title={t(key, { name: option.name })}
                                        disabled={busy || !options[index + step]} onClick={() => moveMode(index, step)}
                                        className="shrink-0 w-8 h-9 flex items-center justify-center rounded-lg text-txt-muted hover:text-txt-primary disabled:opacity-30">
                                        <Icon size={16} />
                                    </button>
                                ))}
                                {onOptionsChange && <button type="button" aria-label={t('edit', { name: option.name })} title={t('edit', { name: option.name })}
                                    onClick={() => { setDuplicate(false); setEditing({ id: option.id, name: option.name, inBase: !!option.inBase, deleting: false }); }}
                                    className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-txt-muted hover:text-txt-primary">
                                    <Pencil size={14} />
                                </button>}
                            </div>
                        ))}
                    </div>}
                    {summary && <p aria-live="polite" className={`mt-2 text-xs ${summary.warning ? 'font-bold text-status-warning' : 'text-txt-secondary'}`}>{summary.message}</p>}
                    <div data-reveal className="mt-2 flex flex-col gap-2 border-t border-surface-border pt-2">
                        <input aria-label={t('name')} value={name} maxLength={60} placeholder={t('name')}
                            onChange={event => { setName(event.target.value); setDuplicate(false); }}
                            className={inputClass} />
                        {duplicate && !editing && <p role="alert" className="text-xs text-status-danger">{t('duplicateName')}</p>}
                        <button type="button" disabled={busy || !name.trim()} onClick={addMode}
                            className="p-2 rounded-lg border border-surface-border text-brand-primary font-bold disabled:opacity-50">
                            {t('create')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
