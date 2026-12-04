import { useState } from 'react';
import { useScoreboardModesTranslation } from '../../../i18n/scoreboard_modes';
import type { ScoreboardMode } from '../../../types';
import { generateId } from '../../../utils/idGenerator';
import { toggleMode } from '../../../utils/scoreboardModes';

export interface ColumnModeAssignment {
    options: ScoreboardMode[];
    requiredModeIds: string[];
}

interface Props {
    assignment: ColumnModeAssignment;
    summary?: string;
    open: boolean;
    onToggle: () => void;
    onChange: (assignment: ColumnModeAssignment) => void;
}

export default function ColumnModePicker({ assignment, summary, open, onToggle, onChange }: Props) {
    const t = useScoreboardModesTranslation();
    const [name, setName] = useState('');
    const [group, setGroup] = useState('');
    const [duplicate, setDuplicate] = useState(false);
    const { options, requiredModeIds } = assignment;

    const addMode = () => {
        if (!name.trim()) return;
        if (options.some(option => option.name === name.trim())) {
            setDuplicate(true);
            return;
        }
        const option = { id: generateId(), name: name.trim(), group: group.trim() || undefined };
        const nextOptions = [...options, option];
        onChange({ options: nextOptions, requiredModeIds: toggleMode(nextOptions, requiredModeIds, option.id) });
        setName('');
        setGroup('');
    };

    return (
        <div className="relative min-w-0">
            <button type="button" aria-expanded={open} onClick={onToggle}
                className="w-full h-full px-2 py-3 rounded-xl border border-surface-border text-txt-primary bg-modal-bg-elevated text-xs font-bold truncate"
                title={requiredModeIds.length ? options.filter(option => requiredModeIds.includes(option.id)).map(option => option.name).join(' + ') : t('original')}>
                {t('modes')}{requiredModeIds.length > 0 && ` (${requiredModeIds.length})`}
            </button>
            {open && (
                <div aria-label={t('modes')} role="group" className="absolute left-0 bottom-full mb-2 w-72 max-w-[calc(100vw-2rem)] z-30 max-h-[52vh] overflow-auto rounded-xl border border-surface-border bg-modal-bg-elevated p-3 shadow-xl">
                    <button type="button" aria-pressed={!requiredModeIds.length}
                        onClick={() => onChange({ options, requiredModeIds: [] })}
                        className="w-full text-left p-2 rounded-lg bg-surface-alt text-txt-primary">
                        {t('original')}
                    </button>
                    {options.length > 0 && <fieldset className="mt-2">
                        <legend className="text-xs text-txt-muted">{t('applies')}</legend>
                        {options.map(option => (
                            <label key={option.id} className="flex min-h-10 items-center gap-2 p-1 break-all text-sm">
                                <input type="checkbox" checked={requiredModeIds.includes(option.id)}
                                    onChange={() => onChange({ options, requiredModeIds: toggleMode(options, requiredModeIds, option.id) })} />
                                <span>{option.name}{option.group && <small className="text-txt-muted ml-1">({option.group})</small>}</span>
                            </label>
                        ))}
                    </fieldset>}
                    <div className="mt-2 flex flex-col gap-2 border-t border-surface-border pt-2">
                        <input aria-label={t('name')} value={name} maxLength={60} placeholder={t('name')}
                            onChange={event => { setName(event.target.value); setDuplicate(false); }}
                            className="w-full rounded border border-surface-border bg-modal-bg p-2" />
                        <input aria-label={t('group')} value={group} maxLength={60} placeholder={t('group')}
                            onChange={event => setGroup(event.target.value)}
                            className="w-full rounded border border-surface-border bg-modal-bg p-2" />
                        {duplicate && <p role="alert" className="text-xs text-status-danger">{t('duplicateName')}</p>}
                        <button type="button" disabled={!name.trim()} onClick={addMode}
                            className="p-2 rounded-lg border border-surface-border text-brand-primary font-bold disabled:opacity-50">
                            {t('create')}
                        </button>
                    </div>
                    {summary && <p className="mt-2 text-xs text-txt-secondary">{summary}</p>}
                </div>
            )}
        </div>
    );
}
