import { useState, type InputHTMLAttributes } from 'react';

type Passed = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown' | 'aria-label'>;

interface Props extends Passed {
    label: string;
    value: string;
    /** Stores what was typed, once the field is left or Enter is pressed; not called for an empty or unchanged value. */
    onCommit: (value: string) => void | Promise<unknown>;
    /** Runs on every keystroke, e.g. to clear an error about the previous attempt. */
    onEdit?: () => void;
}

/**
 * A text edited in place. What is typed stays a draft until the field is left; afterwards the field shows
 * the stored value again, so an empty or refused text goes back by itself.
 */
export default function DraftField({ label, value, onCommit, onEdit, className = '', ...input }: Props) {
    const [draft, setDraft] = useState<string>();
    const commit = () => {
        const typed = draft?.trim();
        const saving = typed && typed !== value ? onCommit(typed) : undefined;
        // While it is being stored the typed text stays, so the old one does not flash up.
        if (saving) void saving.finally(() => setDraft(undefined));
        else setDraft(undefined);
    };
    return <input type="text" {...input} aria-label={label} value={draft ?? value} className={`field text-sm ${className}`}
        onChange={event => { setDraft(event.target.value); onEdit?.(); }}
        onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
}
