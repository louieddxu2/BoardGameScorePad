import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import BottomPanel from '../../ui/BottomPanel';
import DraftField from '../../ui/DraftField';
import { DROP_SLOT, LIFTED, ListRow, RowHandle, RowIcon } from '../../ui/ListRow';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import { fitGroupButtons, getBaseModeIds, getModeGroups, groupMinimums, normalizeModeIds, toggleMode } from '../../../utils/scoreboardModes';
import { useDragOrder } from './useDragOrder';
import ColumnModeGroupHeader, { withGroup } from './ColumnModeGroups';
import { GROUP_SLOT, dropModes, groupAbove, visibleSlots } from './modeSlots';

export interface ColumnModeAssignment {
    options: ScoreboardMode[];
    requiredModeIds: string[];
}

interface Props {
    assignment: ColumnModeAssignment;
    /** One sentence on where the item shows with the current choice. */
    summary?: { message: string; warning?: boolean };
    open: boolean;
    onToggle: () => void;
    /** Takes every edit, of the module list too, as a draft that is stored when the item is saved. */
    onChange: (assignment: ColumnModeAssignment) => void;
    otherRequirements?: string[][];
    /** How many other rows depend on an expansion, so deleting it can say what happens to them. */
    countRows?: (id: string) => number;
}

/** Sets the open group's modules, and the button that adds one, under its title row. */
const groupIndent = 'ml-4 pl-1.5';
const addButton = 'flex items-center justify-center gap-1 p-2 rounded-lg border border-dashed border-surface-border text-sm text-brand-primary font-bold';
const smallButton = 'p-2 rounded-lg border border-surface-border text-sm';

export default function ColumnModePicker({ assignment, summary, open, onToggle, onChange, countRows, otherRequirements = [] }: Props) {
    const t = useScoreboardModesTranslation();
    /** The expansion whose delete asks first, because rows depend on it; and one whose new name was taken. */
    const [deleting, setDeleting] = useState<string>();
    const [taken, setTaken] = useState<string>();
    /** A module or group just added, whose name field takes the focus so it can be named straight away. */
    const [naming, setNaming] = useState<string>();
    const { requiredModeIds } = assignment;
    const requirements = [...otherRequirements, requiredModeIds];
    const minimums = groupMinimums(assignment.options, requirements);
    const options = fitGroupButtons(assignment.options, minimums);
    const groups = getModeGroups(options);
    /** The one group unfolded in the list; at first the one this item is ticked in. */
    const [openGroup, showGroup] = useState(() => options.find(option => option.group && requiredModeIds.includes(option.id))?.group);
    const [editingDefaults, setEditingDefaults] = useState(false);
    const activeHeader = useRef<HTMLDivElement>(null);
    const setOpenGroup = (name?: string) => {
        showGroup(name);
        setEditingDefaults(false);
    };
    const editingGroup = editingDefaults && open ? groups.find(group => group.name === openGroup) : undefined;
    const defaults = editingGroup ? getBaseModeIds(editingGroup.members) : [];
    useEffect(() => { if (!open) setEditingDefaults(false); }, [open]);
    const popupRef = useRef<HTMLDivElement>(null);
    const slide = useRef<{ name: string; entering: boolean }>();

    const toggleDefaults = (name: string, show: boolean) => {
        slide.current = name === openGroup ? { name, entering: show } : undefined;
        showGroup(name);
        setEditingDefaults(show);
        if (show) setDeleting(undefined);
    };

    useLayoutEffect(() => {
        const box = popupRef.current;
        const header = activeHeader.current;
        const pending = slide.current;
        slide.current = undefined;
        if (!box || !open) return;

        const rows = Array.from(box.querySelectorAll<HTMLElement>('[data-mode-group]'))
            .filter(row => row.dataset.modeGroup === openGroup);
        const last = rows[rows.length - 1];
        let target: number | undefined;
        if (header && last) {
            // Ignore a clipped edge, but keep the title and last option readable.
            const bottom = last.offsetTop + last.offsetHeight;
            if (header.offsetTop < box.scrollTop || bottom > box.scrollTop + box.clientHeight + 12) {
                target = Math.max(0, Math.min(header.offsetTop - 8, box.scrollHeight - box.clientHeight));
            }
        }
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            if (target !== undefined) box.scrollTop = target;
            return;
        }

        const animations: Animation[] = [];
        if (pending && pending.name === openGroup) {
            for (const row of rows) {
                const animation = row.firstElementChild?.animate?.([
                    pending.entering
                        ? { transform: 'translateX(2rem)', clipPath: 'inset(0)' }
                        : { transform: 'translateX(-2rem)', clipPath: 'inset(0 0 0 2rem)' },
                    { transform: 'translateX(0)', clipPath: 'inset(0)' },
                ], { duration: 300, easing: 'cubic-bezier(0.22, 0.65, 0.3, 1)' });
                if (animation) animations.push(animation);
            }
        }
        if (target === undefined || Math.abs(box.scrollTop - target) < 1) return;

        const top = target;
        const scroll = () => {
            if (box.scrollTo) box.scrollTo({ top, behavior: 'smooth' });
            else box.scrollTop = top;
        };
        if (!animations.length) {
            scroll();
            return;
        }

        // Hold the horizontal motion until native scrolling settles, including
        // browsers without scrollend and scrolls interrupted by a touch.
        animations.forEach(animation => animation.pause());
        const cleanup = () => {
            window.clearTimeout(timer);
            box.removeEventListener('scrollend', resume);
            box.removeEventListener('scroll', postpone);
        };
        const resume = () => {
            cleanup();
            animations.forEach(animation => animation.play());
        };
        let timer = window.setTimeout(resume, 160);
        const postpone = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(resume, 80);
        };
        box.addEventListener('scrollend', resume);
        box.addEventListener('scroll', postpone);
        scroll();
        return cleanup;
    }, [open, editingDefaults, openGroup]);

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

    const newModule = (): ScoreboardMode => {
        let count = options.length + 1;
        while (takenName(t('newModeName', { n: String(count) }))) count += 1;
        return { id: generateId(), name: t('newModeName', { n: String(count) }) };
    };

    /** Puts in a new module, ticked for this item, at `index` of the list. */
    const insertMode = (option: ScoreboardMode, index: number) => {
        const nextOptions = [...options.slice(0, index), option, ...options.slice(index)];
        onChange({ options: nextOptions, requiredModeIds: toggleMode(nextOptions, requiredModeIds, option.id) });
    };

    /** Adds a module with a placeholder name, last in `group` or out of all groups, and puts the cursor in its name. */
    const addMode = (group?: string) => {
        const option = group ? withGroup(options, newModule(), group) : newModule();
        const last = group ? options.map(item => item.group).lastIndexOf(group) : -1;
        insertMode(option, last >= 0 ? last + 1 : options.length);
        if (group) setOpenGroup(group);
        setNaming(option.id);
    };

    /** Adds a group holding one new module, unfolds it and puts the cursor in the group's name. */
    const addGroup = () => {
        let count = groups.length + 1;
        while (options.some(option => option.group === t('newGroupName', { n: String(count) }))) count += 1;
        const group = t('newGroupName', { n: String(count) });
        insertMode({ ...newModule(), group }, options.length);
        setOpenGroup(group);
        setNaming(GROUP_SLOT + group);
    };

    const changeOptions = (proposed: ScoreboardMode[], defaults?: string[]) => {
        // Recompute after a drag before normalizing the edited row or its defaults.
        const nextOptions = fitGroupButtons(proposed, groupMinimums(proposed, requirements));
        const selected = defaults ?? getBaseModeIds(nextOptions);
        // Lowering a limit or moving a module can leave more defaults than the group allows.
        const updated = nextOptions.map(option => {
            if (!!option.inBase === selected.includes(option.id)) return option;
            const { inBase, ...rest } = option;
            return inBase ? rest : { ...rest, inBase: true };
        });
        onChange({ options: updated, requiredModeIds: normalizeModeIds(updated, requiredModeIds) });
    };

    /** Takes a name typed in the list, unless another module has it. */
    const renameMode = (option: ScoreboardMode, name: string) => {
        if (takenName(name, option.id)) setTaken(option.id);
        else changeOptions(options.map(item => item.id === option.id ? { ...item, name } : item));
    };

    /** Remove just this requirement. Other items are updated when the draft is saved. */
    const deleteMode = (id: string) => {
        onChange({ options: fitGroupButtons(options.filter(option => option.id !== id)), requiredModeIds: requiredModeIds.filter(item => item !== id) });
        setDeleting(undefined);
    };

    /**
     * Takes the order the modules were dragged into (it is the order of the bar below the grid); a module
     * dropped under the open group's title or one of its members joins that group, anywhere else it leaves it.
     */
    const reorder = useDragOrder(visibleSlots(options, openGroup), (order, moved) => changeOptions(dropModes(options, order, moved, openGroup)));

    /** A drag handle for a row; `beforeDrag` runs as it is pressed (a group folds, so it moves as one row). */
    const renderHandle = (slot: string, label: string, beforeDrag?: () => void) => {
        const props = reorder.handleProps(slot);
        return <RowHandle {...props} label={label} onPointerDown={event => { beforeDrag?.(); props.onPointerDown(event); }} />;
    };

    /** The handle column stays while groups fold, so nothing shifts; handles show once there are rows to swap. */
    const sortable = reorder.order.length > 1;
    const noHandle = sortable || options.length > 1 ? null : undefined;
    /** Whether the row at `index` stands in the open group; a row being dragged counts by where it is now. */
    const inOpenGroup = (index: number) => {
        const slot = reorder.order[index];
        return slot === reorder.dragging ? !!groupAbove(reorder.order, index, options, openGroup)
            : options.some(option => option.id === slot && !!option.group && option.group === openGroup);
    };
    const lastInGroup = reorder.order.reduce((last, _slot, index) => inOpenGroup(index) ? index : last, -1);

    const renderDeleteAsk = (option: ScoreboardMode) => (
        <div className="mb-1 flex flex-col gap-2 rounded-lg bg-surface-alt p-2 text-sm">
            <p>{t('deleteAsk', { name: option.name, count: String(countRows?.(option.id) ?? 0) })}</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => deleteMode(option.id)} className={`${smallButton} text-status-danger`}>{t('delete')}</button>
                <button type="button" onClick={() => setDeleting(undefined)} className={smallButton}>{t('cancel')}</button>
            </div>
        </div>
    );

    return (
        <div className="relative min-w-0">
            <button type="button" aria-expanded={open} onClick={onToggle}
                className="w-full h-full px-2 py-3 rounded-xl border border-surface-border text-txt-primary bg-modal-bg-elevated text-xs font-bold truncate"
                title={requiredModeIds.length ? options.filter(option => requiredModeIds.includes(option.id)).map(option => option.name).join(' + ') : t('base')}>
                {t('modes')}{requiredModeIds.length > 0 && ` (${requiredModeIds.length})`}
            </button>
            {open && <BottomPanel id="column-mode-picker" title={t('modes')} closeLabel={t('closeMenu')} onClose={onToggle} scrollRef={popupRef}
                footer={summary && <p aria-live="polite" className={`text-xs ${summary.warning ? 'font-bold text-status-warning' : 'text-txt-secondary'}`}>{summary.message}</p>}>
                <div className="flex min-h-11 items-center justify-between gap-2">
                    <span className="text-sm font-bold text-txt-secondary">{t('membership')}</span>
                    <button type="button" onClick={addGroup}
                        className="shrink-0 flex items-center gap-1 rounded-lg border border-surface-border px-2 py-1.5 text-xs font-bold text-brand-primary">
                        <Plus size={14} />{t('createGroup')}
                    </button>
                </div>
                {options.length > 0 && <div data-drag-list className="mt-2">
                    {reorder.order.map((slot, index) => {
                        if (slot.startsWith(GROUP_SLOT)) {
                            const group = groups.find(item => GROUP_SLOT + item.name === slot);
                            const lifted = reorder.dragging === slot;
                            return group && <div key={slot} data-drag-id={slot} ref={editingGroup === group ? activeHeader : undefined}
                                className={lifted ? DROP_SLOT : ''}><div className={lifted ? `rounded-lg ${LIFTED}` : ''}>
                                <ColumnModeGroupHeader minimum={minimums.get(group.name) ?? 1} group={group} options={options} open={openGroup === group.name}
                                    settings={editingGroup === group}
                                    setSettings={show => toggleDefaults(group.name, show)}
                                    checked={group.members.filter(member => requiredModeIds.includes(member.id)).length}
                                    onToggle={() => setOpenGroup(openGroup === group.name ? undefined : group.name)}
                                    onSave={next => {
                                        if (openGroup === group.name && !next.some(item => item.group === group.name)) setOpenGroup();
                                        changeOptions(next);
                                    }}
                                    onRenamed={name => {
                                        if (openGroup === group.name) showGroup(name);
                                    }}
                                    handle={sortable ? renderHandle(slot, t('dragOrder', { name: group.name }),
                                        () => { if (openGroup === group.name) setOpenGroup(undefined); }) : noHandle} />
                            </div></div>;
                        }
                        const option = options.find(item => item.id === slot);
                        // A folded group's members leave the list, also while it is folded for a drag.
                        if (!option || (option.group && option.group !== openGroup && slot !== reorder.dragging)) return null;
                        const addToGroup = openGroup && index === lastInGroup && <div className={`${groupIndent} py-1`}>
                            <button type="button" aria-label={t('groupAddTo', { group: openGroup })} onClick={() => addMode(openGroup)}
                                className={`w-full ${addButton}`}>
                                <Plus size={16} />{t('create')}
                            </button>
                        </div>;
                        if (editingGroup && option.group === editingGroup.name) {
                            const selected = defaults.includes(option.id);
                            const disabled = !selected && editingGroup.pick > 1 && defaults.length >= editingGroup.pick;
                            return <div key={option.id} data-drag-id={option.id} data-mode-group={option.group}
                                className="ml-4 overflow-clip border-l-2 border-brand-primary pl-2 py-0.5">
                                <label className={`flex min-h-10 items-center gap-3 rounded-lg border px-3 text-sm
                                    ${selected ? 'border-brand-primary/50 bg-brand-primary/10 text-txt-primary'
                                        : 'border-surface-border bg-modal-bg'}
                                    ${disabled ? 'text-txt-muted' : 'cursor-pointer'}`}>
                                    <input type="checkbox" disabled={disabled} checked={selected} className="h-4 w-4 shrink-0 accent-brand-primary"
                                        onChange={() => changeOptions(options, toggleMode(options, getBaseModeIds(options), option.id))} />
                                    <span className="min-w-0 break-words">{option.name}</span>
                                </label>
                            </div>;
                        }
                        return <Fragment key={option.id}>
                            <div data-drag-id={option.id} data-mode-group={option.group} className={`${inOpenGroup(index) ? groupIndent : ''} ${reorder.dragging === option.id ? DROP_SLOT : ''}`}>
                                <ListRow lifted={reorder.dragging === option.id}
                                    handle={sortable ? renderHandle(option.id, t('dragOrder', { name: option.name })) : noHandle}
                                    lead={<input type="checkbox" aria-label={option.name} checked={requiredModeIds.includes(option.id)}
                                        onChange={() => onChange({ options, requiredModeIds: toggleMode(options, requiredModeIds, option.id) })} />}
                                    actions={
                                        <RowIcon label={t('deleteNamed', { name: option.name })}
                                            onClick={() => countRows?.(option.id) ? setDeleting(option.id) : deleteMode(option.id)}>
                                            <Trash2 size={15} />
                                        </RowIcon>
                                    }>
                                    <DraftField label={t('rename', { name: option.name })} value={option.name} maxLength={60} data-mode-name={option.id}
                                        onEdit={() => setTaken(undefined)} onCommit={name => renameMode(option, name)} className="w-full" />
                                </ListRow>
                                {taken === option.id && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateName')}</p>}
                                {deleting === option.id && renderDeleteAsk(option)}
                            </div>
                            {addToGroup}
                        </Fragment>;
                    })}
                </div>}
                <button type="button" onClick={() => addMode()}
                    className={`mt-2 w-full ${addButton}`}>
                    <Plus size={16} />{t('create')}
                </button>
            </BottomPanel>}
        </div>
    );
}
