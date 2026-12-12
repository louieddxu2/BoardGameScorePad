import { useEffect, useId, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import BottomPanel from '../../ui/BottomPanel';
import DraftField from '../../ui/DraftField';
import { ListRow, RowHandle, RowIcon, RowTag } from '../../ui/ListRow';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import { getModeGroups, normalizeModeIds, toggleMode } from '../../../utils/scoreboardModes';
import { useDragOrder } from './useDragOrder';
import ColumnModeGroupHeader, { withGroup } from './ColumnModeGroups';
import { GROUP_SLOT, dropModes, groupAbove, visibleSlots } from './modeSlots';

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

const smallButton = 'p-2 rounded-lg border border-surface-border text-sm';

export default function ColumnModePicker({ assignment, summary, open, onToggle, onChange, onOptionsChange, countRows }: Props) {
    const t = useScoreboardModesTranslation();
    /** The expansion whose delete asks first, because rows depend on it; and one whose new name was taken. */
    const [deleting, setDeleting] = useState<string>();
    const [taken, setTaken] = useState<string>();
    /** A module or group just added, whose name field takes the focus so it can be named straight away. */
    const [naming, setNaming] = useState<string>();
    const [busy, setBusy] = useState(false);
    const { options, requiredModeIds } = assignment;
    /** The one group unfolded in the list; at first the one this item is ticked in. */
    const [openGroup, setOpenGroup] = useState(() => options.find(option => option.group && requiredModeIds.includes(option.id))?.group);
    const alwaysId = useId();
    const popupRef = useRef<HTMLDivElement>(null);

    const groups = getModeGroups(options);
    const takenName = (value: string, exceptId?: string) => options.some(option => option.id !== exceptId && option.name === value);

    useEffect(() => {
        if (!naming) return;
        const [key, value] = naming.startsWith(GROUP_SLOT) ? ['groupName', naming.slice(GROUP_SLOT.length)] : ['modeName', naming];
        const field = [...popupRef.current?.querySelectorAll<HTMLInputElement>('input') ?? []].find(input => input.dataset[key] === value);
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

    const newModule = (): ScoreboardMode => {
        let count = options.length + 1;
        while (takenName(t('newModeName', { n: String(count) }))) count += 1;
        return { id: generateId(), name: t('newModeName', { n: String(count) }) };
    };

    /** Stores a new module, ticked for this item, at `index` of the list. */
    const insertMode = (option: ScoreboardMode, index: number) => {
        const nextOptions = [...options.slice(0, index), option, ...options.slice(index)];
        return commit({ type: 'save', options: nextOptions },
            { options: nextOptions, requiredModeIds: toggleMode(nextOptions, requiredModeIds, option.id) });
    };

    /** Adds a module with a placeholder name, last in `group` or out of all groups, and puts the cursor in its name. */
    const addMode = async (group?: string) => {
        const option = group ? withGroup(options, newModule(), group) : newModule();
        const last = group ? options.map(item => item.group).lastIndexOf(group) : -1;
        if (await insertMode(option, last >= 0 ? last + 1 : options.length)) {
            if (group) setOpenGroup(group);
            setNaming(option.id);
        }
    };

    /** Adds a group holding one new module, unfolds it and puts the cursor in the group's name. */
    const addGroup = async () => {
        let count = groups.length + 1;
        while (options.some(option => option.group === t('newGroupName', { n: String(count) }))) count += 1;
        const group = t('newGroupName', { n: String(count) });
        if (await insertMode({ ...newModule(), group }, options.length)) {
            setOpenGroup(group);
            setNaming(GROUP_SLOT + group);
        }
    };

    const saveOptions = (nextOptions: ScoreboardMode[]) => commit({ type: 'save', options: nextOptions },
        { options: nextOptions, requiredModeIds: normalizeModeIds(nextOptions, requiredModeIds) });

    /** Stores a name typed in the list, unless another module has it. */
    const renameMode = (option: ScoreboardMode, name: string) => {
        if (!takenName(name, option.id)) return saveOptions(options.map(item => item.id === option.id ? { ...item, name } : item));
        setTaken(option.id);
    };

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

    /**
     * Stores the order the modules were dragged into (it is the order of the bar below the grid); a module
     * dropped under the open group's title or one of its members joins that group, anywhere else it leaves it.
     */
    const reorder = useDragOrder(visibleSlots(options, openGroup), (order, moved) => saveOptions(dropModes(options, order, moved, openGroup)));

    /** A drag handle for a row; `beforeDrag` runs as it is pressed (a group folds, so it moves as one row). */
    const renderHandle = (slot: string, label: string, beforeDrag?: () => void) => {
        const props = reorder.handleProps(slot);
        return <RowHandle {...props} label={label} onPointerDown={event => { beforeDrag?.(); props.onPointerDown(event); }} />;
    };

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
            {open && <BottomPanel id="column-mode-picker" title={t('modes')} closeLabel={t('closeMenu')} onClose={onToggle} scrollRef={popupRef}
                footer={summary && <p aria-live="polite" className={`text-xs ${summary.warning ? 'font-bold text-status-warning' : 'text-txt-secondary'}`}>{summary.message}</p>}>
                <ListRow
                    lead={<input id={alwaysId} type="checkbox" checked={!requiredModeIds.length}
                        onChange={() => { if (requiredModeIds.length) onChange({ options, requiredModeIds: [] }); }} />}
                    actions={<button type="button" disabled={busy} onClick={() => void addGroup()}
                        className="shrink-0 flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1.5 text-xs font-bold text-brand-primary disabled:opacity-50">
                        <Plus size={14} />{t('createGroup')}
                    </button>}>
                    <label htmlFor={alwaysId} className="flex-1 py-3 text-sm text-txt-primary">{t('alwaysShown')}</label>
                </ListRow>
                {options.length > 0 && <div data-drag-list className="mt-2">
                    {reorder.order.map((slot, index) => {
                        if (slot.startsWith(GROUP_SLOT)) {
                            const group = groups.find(item => GROUP_SLOT + item.name === slot);
                            return group && <div key={slot} data-drag-id={slot}>
                                <ColumnModeGroupHeader group={group} options={options} busy={busy} open={openGroup === group.name}
                                    checked={group.members.filter(member => requiredModeIds.includes(member.id)).length}
                                    onToggle={() => setOpenGroup(openGroup === group.name ? undefined : group.name)}
                                    onAdd={() => void addMode(group.name)} onSave={saveOptions}
                                    onRenamed={name => setOpenGroup(open => open === group.name ? name : open)}
                                    handle={onOptionsChange && reorder.order.length > 1 ? renderHandle(slot, t('dragOrder', { name: group.name }),
                                        () => { if (openGroup === group.name) setOpenGroup(undefined); }) : undefined} />
                            </div>;
                        }
                        const option = options.find(item => item.id === slot);
                        // A folded group's members leave the list, also while it is folded for a drag.
                        if (!option || (option.group && option.group !== openGroup && slot !== reorder.dragging)) return null;
                        const inGroup = slot === reorder.dragging ? !!groupAbove(reorder.order, index, options, openGroup) : !!option.group;
                        return <div key={option.id} data-drag-id={option.id} className={inGroup ? 'ml-4 border-l-2 border-brand-primary pl-3' : ''}>
                            <ListRow lifted={reorder.dragging === option.id}
                                lead={<input type="checkbox" aria-label={option.name} checked={requiredModeIds.includes(option.id)}
                                    onChange={() => onChange({ options, requiredModeIds: toggleMode(options, requiredModeIds, option.id) })} />}
                                actions={onOptionsChange && <>
                                    <RowTag tone={option.inBase ? 'on' : 'quiet'} aria-pressed={!!option.inBase} disabled={busy} title={t('inBase')}
                                        onClick={() => void toggleInBase(option)}>
                                        {t('baseTag')}
                                    </RowTag>
                                    <RowIcon label={t('deleteNamed', { name: option.name })} disabled={busy}
                                        onClick={() => countRows?.(option.id) ? setDeleting(option.id) : void deleteMode(option.id)}>
                                        <Trash2 size={15} />
                                    </RowIcon>
                                    {reorder.order.length > 1 && renderHandle(option.id, t('dragOrder', { name: option.name }))}
                                </>}>
                                <DraftField label={t('rename', { name: option.name })} value={option.name} maxLength={60} data-mode-name={option.id}
                                    onEdit={() => setTaken(undefined)} onCommit={name => renameMode(option, name)} className="w-full" />
                            </ListRow>
                            {taken === option.id && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateName')}</p>}
                            {deleting === option.id && renderDeleteAsk(option)}
                        </div>;
                    })}
                </div>}
                <button type="button" disabled={busy} onClick={() => void addMode()}
                    className="mt-2 w-full flex items-center justify-center gap-1 p-2 rounded-lg border border-dashed border-surface-border text-sm text-brand-primary font-bold disabled:opacity-50">
                    <Plus size={16} />{t('create')}
                </button>
            </BottomPanel>}
        </div>
    );
}
