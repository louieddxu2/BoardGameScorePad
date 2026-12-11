import { useEffect, useRef, useState } from 'react';
import { GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import { normalizeModeIds, toggleMode } from '../../../utils/scoreboardModes';
import { useDragOrder } from './useDragOrder';
import ColumnModeGroups, { withGroup } from './ColumnModeGroups';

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
    /** Names being typed in the list, by expansion; stored when the field is left. */
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    /** The expansion whose delete asks first, because rows depend on it; and one whose new name was taken. */
    const [deleting, setDeleting] = useState<string>();
    const [taken, setTaken] = useState<string>();
    /** The module whose group is being typed, and what is typed. */
    const [grouping, setGrouping] = useState<{ id: string; value: string }>();
    /** A module just added, whose name field takes the focus so it can be named straight away. */
    const [naming, setNaming] = useState<string>();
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

    useEffect(() => {
        if (!naming) return;
        const field = popupRef.current?.querySelector<HTMLInputElement>(`[data-mode-name="${naming}"]`);
        if (!field) return;
        setNaming(undefined);
        field.focus();
        field.select();
    }, [naming, options]);

    /** Stores the change first, so the list in the popup never shows an expansion the board does not have. */
    const commit = async (change: ModeOptionsChange, next: ColumnModeAssignment) => {
        if (busy) return false;
        setBusy(true);
        const saved = onOptionsChange ? await onOptionsChange(change) : true;
        setBusy(false);
        if (saved) onChange(next);
        return saved;
    };

    /** Adds a module with a placeholder name and puts the cursor in its name, ready to be typed over. */
    const addMode = async () => {
        let count = options.length + 1;
        while (takenName(t('newModeName', { n: String(count) }))) count += 1;
        const option = { id: generateId(), name: t('newModeName', { n: String(count) }) };
        const nextOptions = [...options, option];
        if (await commit({ type: 'save', options: nextOptions },
            { options: nextOptions, requiredModeIds: toggleMode(nextOptions, requiredModeIds, option.id) })) {
            setNaming(option.id);
        }
    };

    const saveOptions = (nextOptions: ScoreboardMode[]) => commit({ type: 'save', options: nextOptions },
        { options: nextOptions, requiredModeIds: normalizeModeIds(nextOptions, requiredModeIds) });

    /** Stores a name typed in the list; an empty or taken name goes back to the stored one. */
    const renameMode = async (option: ScoreboardMode) => {
        const draft = drafts[option.id];
        if (draft === undefined) return;
        const trimmed = draft.trim();
        const clear = () => setDrafts(({ [option.id]: _done, ...rest }) => rest);
        if (!trimmed || trimmed === option.name) return clear();
        if (takenName(trimmed, option.id)) {
            setTaken(option.id);
            return clear();
        }
        await saveOptions(options.map(item => item.id === option.id ? { ...item, name: trimmed } : item));
        clear();
    };

    /** Stores the group typed for a module; an empty name takes it out of its group. */
    const assignGroup = async (option: ScoreboardMode) => {
        if (!grouping || grouping.id !== option.id) return;
        const group = grouping.value.trim();
        setGrouping(undefined);
        if (group === (option.group ?? '')) return;
        await saveOptions(options.map(item => item.id === option.id ? withGroup(options, item, group) : item));
    };
    const groupNames = [...new Set(options.flatMap(option => option.group ? [option.group] : []))];

    const toggleInBase = (option: ScoreboardMode) => saveOptions(options.map(item => {
        if (item.id !== option.id) return item;
        const { inBase, ...rest } = item;
        return inBase ? rest : { ...rest, inBase: true };
    }));

    /** Deletes the expansion with its items; to keep an item, move it back to the base game first. */
    const deleteMode = async (id: string) => {
        if (await commit({ type: 'delete', id },
            { options: options.filter(option => option.id !== id), requiredModeIds: requiredModeIds.filter(item => item !== id) })) {
            setDeleting(undefined);
        }
    };

    /** Stores the order the expansions were dragged into; it is the order of the bar below the grid. */
    const reorder = useDragOrder(options.map(option => option.id), ids => {
        return saveOptions(ids.map(id => options.find(option => option.id === id)!));
    });

    const renderDeleteAsk = (option: ScoreboardMode) => (
        <div className="mb-1 flex flex-col gap-2 rounded-lg bg-surface-alt p-2 text-sm">
            <p>{t('deleteAsk', { name: option.name, count: String(countRows?.(option.id) ?? 0) })}</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => deleteMode(option.id)} className={`${smallButton} text-status-danger`}>{t('delete')}</button>
                <button type="button" onClick={() => setDeleting(undefined)} className={smallButton}>{t('cancel')}</button>
            </div>
        </div>
    );

    return (
        <div className="relative min-w-0">
            <button type="button" aria-expanded={open} onClick={onToggle}
                className="w-full h-full px-2 py-3 rounded-xl border border-surface-border text-txt-primary bg-modal-bg-elevated text-xs font-bold truncate"
                title={requiredModeIds.length ? options.filter(option => requiredModeIds.includes(option.id)).map(option => option.name).join(' + ') : t('original')}>
                {t('modes')}{requiredModeIds.length > 0 && ` (${requiredModeIds.length})`}
            </button>
            {open && (
                <div ref={popupRef} data-drag-scroll aria-label={t('modes')} role="group"
                    className="absolute left-0 bottom-full mb-2 w-[22rem] max-w-[calc(100vw-2rem)] z-30 overflow-auto rounded-xl border border-surface-border bg-modal-bg-elevated p-3 shadow-xl"
                    style={{ maxHeight: visibleHeight ? `min(70vh, ${Math.max(160, visibleHeight - FOOTER_SPACE)}px)` : '70vh' }}
                    onFocus={event => {
                        const block = (event.target as HTMLElement).closest<HTMLElement>('[data-reveal]');
                        focusedBlock.current = block;
                        if (block && popupRef.current) revealIn(popupRef.current, block);
                    }}>
                    <label className="flex min-h-10 items-center gap-1 px-1 text-sm text-txt-primary">
                        <input type="checkbox" checked={!requiredModeIds.length} className="shrink-0 m-1"
                            onChange={() => { if (requiredModeIds.length) onChange({ options, requiredModeIds: [] }); }} />
                        {t('alwaysShown')}
                    </label>
                    {options.length > 0 && <div data-drag-list className="mt-2">
                        {reorder.order.map(id => options.find(option => option.id === id)).filter(option => !!option).map(option => <div key={option.id} data-drag-id={option.id}>
                            <div data-reveal className={`flex min-h-10 items-center gap-1 rounded-lg ${reorder.dragging === option.id ? 'bg-surface-alt shadow' : ''}`}>
                                {onOptionsChange && options.length > 1 && <span {...reorder.handleProps(option.id)}
                                    role="button" aria-label={t('dragOrder', { name: option.name })} title={t('dragOrder', { name: option.name })}
                                    className="shrink-0 w-7 h-9 flex items-center justify-center text-txt-muted cursor-grab">
                                    <GripVertical size={16} />
                                </span>}
                                <input type="checkbox" aria-label={option.name} checked={requiredModeIds.includes(option.id)} className="shrink-0 m-1"
                                    onChange={() => onChange({ options, requiredModeIds: toggleMode(options, requiredModeIds, option.id) })} />
                                <span className="relative flex-1 min-w-0">
                                    <input aria-label={t('rename', { name: option.name })} value={drafts[option.id] ?? option.name} maxLength={60}
                                        data-mode-name={option.id}
                                        onChange={event => { setDrafts({ ...drafts, [option.id]: event.target.value }); setTaken(undefined); }}
                                        onBlur={() => void renameMode(option)}
                                        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                                        className="w-full rounded border border-surface-border bg-modal-bg py-1.5 pl-2 pr-6 text-sm focus:border-brand-primary outline-none" />
                                    <Pencil size={12} aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-txt-muted" />
                                </span>
                                {onOptionsChange && <>
                                    <button type="button" aria-expanded={grouping?.id === option.id} disabled={busy}
                                        aria-label={t('groupOf', { name: option.name })} title={t('groupOf', { name: option.name })}
                                        onClick={() => setGrouping(grouping?.id === option.id ? undefined : { id: option.id, value: option.group ?? '' })}
                                        className={`shrink-0 max-w-[5rem] truncate rounded border px-1.5 py-0.5 text-[11px] ${option.group
                                            ? 'border-surface-border text-txt-primary'
                                            : 'border-dashed border-surface-border text-txt-muted'}`}>
                                        {option.group ?? t('groupTag')}
                                    </button>
                                    <button type="button" aria-pressed={!!option.inBase} disabled={busy} title={t('inBase')}
                                        onClick={() => void toggleInBase(option)}
                                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] ${option.inBase
                                            ? 'border-brand-primary bg-brand-primary text-txt-on-color font-bold'
                                            : 'border-dashed border-surface-border text-txt-muted'}`}>
                                        {t('baseTag')}
                                    </button>
                                    <button type="button" aria-label={t('deleteNamed', { name: option.name })} title={t('deleteNamed', { name: option.name })} disabled={busy}
                                        onClick={() => countRows?.(option.id) ? setDeleting(option.id) : void deleteMode(option.id)}
                                        className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-txt-muted hover:text-status-danger">
                                        <Trash2 size={15} />
                                    </button>
                                </>}
                            </div>
                            {grouping?.id === option.id && <div data-reveal className="mb-1 pl-8">
                                <input autoFocus list={`mode-groups-${option.id}`} aria-label={t('groupOf', { name: option.name })}
                                    value={grouping.value} maxLength={60} placeholder={t('groupPlaceholder')}
                                    onChange={event => setGrouping({ id: option.id, value: event.target.value })}
                                    onBlur={() => void assignGroup(option)}
                                    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                                    className={inputClass} />
                                <datalist id={`mode-groups-${option.id}`}>{groupNames.map(group => <option key={group} value={group} />)}</datalist>
                            </div>}
                            {taken === option.id && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateName')}</p>}
                            {deleting === option.id && renderDeleteAsk(option)}
                        </div>)}
                    </div>}
                    <button type="button" disabled={busy} onClick={addMode}
                        className="mt-2 w-full flex items-center justify-center gap-1 p-2 rounded-lg border border-dashed border-surface-border text-brand-primary font-bold disabled:opacity-50">
                        <Plus size={16} />{t('create')}
                    </button>
                    {onOptionsChange && <ColumnModeGroups options={options} busy={busy} onSave={saveOptions} />}
                    {summary && <p aria-live="polite" className={`mt-2 text-xs ${summary.warning ? 'font-bold text-status-warning' : 'text-txt-secondary'}`}>{summary.message}</p>}
                </div>
            )}
        </div>
    );
}
