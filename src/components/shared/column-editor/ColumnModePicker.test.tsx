import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import ColumnModePicker, { type ColumnModeAssignment, type ModeOptionsChange } from './ColumnModePicker';

beforeEach(() => localStorage.setItem('app_language', 'en'));

function Harness({ onOptionsChange }: { onOptionsChange: (change: ModeOptionsChange) => Promise<boolean> }) {
    const [assignment, setAssignment] = useState<ColumnModeAssignment>({
        options: [{ id: 'harbor', name: 'Harbr' }, { id: 'dragon', name: 'Dragon' }], requiredModeIds: ['harbor'],
    });
    return <LanguageProvider>
        <ColumnModePicker assignment={assignment} open onToggle={() => undefined} onChange={setAssignment}
            onOptionsChange={onOptionsChange} countRows={id => id === 'dragon' ? 2 : 0} />
    </LanguageProvider>;
}

it('renames an expansion and deletes one while keeping its items, storing each change at once', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit “Harbr”' }));
    fireEvent.change(screen.getByDisplayValue('Harbr'), { target: { value: 'Harbor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByLabelText('Harbor')).toBeChecked());
    expect(onOptionsChange).toHaveBeenLastCalledWith({
        type: 'save', options: [{ id: 'harbor', name: 'Harbor', group: undefined }, { id: 'dragon', name: 'Dragon' }],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit “Dragon”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('“Dragon” has 2 items.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete expansion, keep items' }));
    await waitFor(() => expect(screen.queryByLabelText('Dragon')).not.toBeInTheDocument());
    expect(onOptionsChange).toHaveBeenLastCalledWith({ type: 'delete', id: 'dragon', keepRows: true });
});

it('keeps the list unchanged when the change could not be stored', async () => {
    render(<Harness onOptionsChange={async () => false} />);
    fireEvent.change(screen.getByPlaceholderText('Expansion name'), { target: { value: 'Winter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add expansion' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add expansion' })).not.toBeDisabled());
    expect(screen.queryByLabelText('Winter')).not.toBeInTheDocument();
});
