import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useModalBackHandler } from '../../../hooks/useModalBackHandler';
import DraftField from '../../ui/DraftField';
import { ListRow, RowIcon } from '../../ui/ListRow';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { getBaseModeIds, toggleMode, type ModeGroup } from '../../../utils/scoreboardModes';

/** A module moved into a group (or out of all groups, with an empty name), taking on the group's settings. */
export function withGroup(options: readonly ScoreboardMode[], option: ScoreboardMode, group: string): ScoreboardMode {
    const { group: _group, groupOptional: _optional, groupPick: _pick, ...rest } = option;
    if (!group) {
        // Leaving a group must not create an independent default with no editor control.
        const { inBase: _default, ...independent } = rest;
        return independent;
    }
    const member = options.find(item => item.id !== option.id && item.group === group);
    return {
        ...rest,
        group,
        ...(member?.groupPick && member.groupPick > 1 ? { groupPick: member.groupPick } : {}),
    };
}

/** The modules with every member of `group` changed by `update`. */
const updateGroup = (options: readonly ScoreboardMode[], group: string, update: (option: ScoreboardMode) => ScoreboardMode) =>
    options.map(option => option.group === group ? update(option) : option);

interface Props {
    group: ModeGroup;
    options: readonly ScoreboardMode[];
    open: boolean;
    settings: boolean;
    setSettings: (show: boolean) => void;
    /** How many members this item is ticked for, shown while the group is folded. */
    checked: number;
    onToggle: () => void;
    onSave: (options: ScoreboardMode[]) => void;
    onRenamed: (name: string) => void;
    /** The drag handle that moves the whole group. */
    handle?: ReactNode;
}

/** The title and default summary stay visible even when the group is folded. */
export default function ColumnModeGroupHeader({ group, options, open, settings, setSettings, checked, onToggle, onSave, onRenamed, handle }: Props) {
    const t = useScoreboardModesTranslation();
    /** The name just typed belongs to another group, so the field went back to the old one. */
    const [taken, setTaken] = useState(false);
    const defaults = getBaseModeIds(group.members);
    const names = group.members.filter(member => defaults.includes(member.id)).map(member => member.name);
    const rename = (name: string) => {
        if (options.some(option => option.group === name)) {
            setTaken(true);
            return;
        }
        onSave(updateGroup(options, group.name, option => ({ ...option, group: name })));
        onRenamed(name);
    };

    const toggleDefault = (id: string) => {
        const next = toggleMode(group.members, defaults, id);
        onSave(updateGroup(options, group.name, ({ inBase: _default, ...member }) =>
            next.includes(member.id) ? { ...member, inBase: true } : member));
    };
    const buttonCount = (n: number) => n === 1 ? t('groupOneButton') : t('groupButtons', { n: String(n) });
    const savePick = (next: number) => onSave(updateGroup(options, group.name, ({ groupPick: _pick, ...rest }) => next > 1 ? { ...rest, groupPick: next } : rest));
    /** Up to every module of the group; a larger number set before modules were deleted stays selectable. */
    const picks = Array.from({ length: Math.max(group.members.length, group.pick) }, (_, index) => index + 1);

    // Balance rows so a seventh or thirteenth choice never sits alone.
    const columns = Math.ceil(picks.length / Math.ceil(picks.length / 6));

    /** Takes every member out of the group; the modules themselves stay. */
    const ungroup = () => onSave(options.map(option => option.group === group.name ? withGroup(options, option, '') : option));

    return (<>
        <ListRow handle={handle}
            lead={<button type="button" aria-expanded={open} aria-label={t('groupToggle', { group: group.name })} onClick={onToggle}
                title={checked > 0 ? t('groupChecked', { n: String(checked) }) : undefined}
                className="relative w-8 h-10 flex items-center justify-center text-txt-muted">
                <ChevronRight size={18} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                {!open && checked > 0 && <span aria-hidden className="absolute top-1 right-0.5 min-w-[14px] h-[14px] rounded-full bg-brand-primary px-0.5 text-[10px] leading-[14px] font-bold text-txt-on-color">{checked}</span>}
            </button>}
            actions={
                <RowIcon label={t('groupUngroup', { group: group.name })} onClick={ungroup}>
                    <span className="rounded border border-dashed border-surface-border p-1">{t('groupUngroupShort')}</span>
                </RowIcon>
            }>
            <DraftField label={t('groupRename', { group: group.name })} value={group.name} maxLength={60} data-group-name={group.name}
                onEdit={() => setTaken(false)} onCommit={rename} className="flex-1 min-w-[3.5rem] font-bold" />
            <button type="button" aria-haspopup="dialog" aria-expanded={settings}
                aria-label={t('groupSettings', { group: group.name })} onClick={() => setSettings(true)}
                className="field flex shrink-0 items-center justify-between gap-1 h-10 px-2 text-xs">
                {buttonCount(group.pick)}<ChevronDown size={15} />
            </button>
        </ListRow>
        <button type="button" aria-haspopup="dialog" aria-expanded={settings} onClick={() => setSettings(true)}
            className={`block min-h-10 max-w-full text-left text-xs text-txt-secondary break-words ${handle === undefined ? 'pl-9' : 'pl-[4.25rem]'}`}>
            {t('defaultSummary', { names: names.join(t('listSep')) || t('noDefaults') })}
        </button>
        {settings && <GroupSettingsDialog name={group.name} onClose={() => setSettings(false)}>
            <div className="grid shrink-0 max-h-[24dvh] gap-1 overflow-y-auto overscroll-contain"
                style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 4rem))` }}>
                {picks.map(pick => (
                    <button key={pick} type="button" aria-pressed={pick === group.pick}
                        aria-label={buttonCount(pick)}
                        onClick={() => savePick(pick)}
                        className={`min-h-9 rounded-lg border text-sm font-bold ${pick === group.pick
                            ? 'border-brand-primary bg-brand-primary text-txt-on-color'
                            : 'border-surface-border bg-modal-bg-elevated text-txt-primary'}`}>
                        {pick}
                    </button>
                ))}
            </div>
            <div className="mt-3 flex min-h-0 flex-col" role="group" aria-label={t('groupDefaults')}>
                <div className="shrink-0 pb-1 text-sm font-bold text-txt-secondary">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <span>{t('groupDefaults')} <span aria-live="polite">{defaults.length}/{group.pick}</span></span>
                        {group.pick > 1 && defaults.length === group.pick && defaults.length < group.members.length &&
                            <span className="text-xs font-normal">{t('swapDefault')}</span>}
                    </span>
                </div>
                <div className="min-h-0 overflow-y-auto overscroll-contain">
                    {group.members.map(member => {
                        const selected = defaults.includes(member.id);
                        const disabled = !selected && group.pick > 1 && defaults.length >= group.pick;
                        return <label key={member.id}
                            className={`flex min-h-9 items-center gap-3 border-t border-surface-border px-2 text-sm ${disabled ? 'text-txt-muted' : 'text-txt-primary'}`}>
                            <input type="checkbox" checked={selected} disabled={disabled} onChange={() => toggleDefault(member.id)} />
                            <span className="min-w-0 break-words">{member.name}</span>
                        </label>;
                    })}
                </div>
            </div>
        </GroupSettingsDialog>}
        {taken && <p role="alert" className="px-1 pb-1 text-xs text-status-danger">{t('duplicateGroup')}</p>}
    </>);
}

function GroupSettingsDialog({ name, onClose, children }: { name: string; onClose: () => void; children: ReactNode }) {
    const t = useScoreboardModesTranslation();
    const title = t('groupSettings', { group: name });
    const { zIndex } = useModalBackHandler(true, onClose, 'module-group-settings');
    const dialog = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        const trigger = document.activeElement;
        dialog.current?.focus({ preventScroll: true });
        return () => {
            if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
        };
    }, []);
    return createPortal(
        <div className="fixed inset-0 flex items-end justify-center safe-area-screen-padding-6" style={{ zIndex }}
            onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
            <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
                onKeyDown={event => {
                    if (event.key === 'Escape') {
                        event.stopPropagation();
                        onClose();
                    }
                    if (event.key !== 'Tab') return;
                    const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])');
                    const first = controls[0];
                    const last = controls[controls.length - 1];
                    const active = document.activeElement;
                    if (event.shiftKey ? active === first || active === dialog.current : active === last) {
                        event.preventDefault();
                        (event.shiftKey ? last : first).focus();
                    }
                }}
                className="modal-container max-w-[18rem] max-h-[min(100%,85dvh)] mb-[4dvh] outline-none">
                <div className="flex shrink-0 items-center justify-between gap-2 pl-3 pr-1 pt-1">
                    <h2 className="modal-title line-clamp-2 whitespace-normal break-words">{t('groupButtonCount', { group: name })}</h2>
                    <button type="button" aria-label={t('closeMenu')} onClick={onClose}
                        className="flex h-10 w-10 shrink-0 items-center justify-center text-txt-muted hover:text-txt-primary">
                        <X size={20} />
                    </button>
                </div>
                <div className="flex min-h-0 flex-col px-3 pb-2">{children}</div>
            </section>
        </div>,
        document.body,
    );
}
