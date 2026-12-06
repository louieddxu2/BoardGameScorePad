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

it('renames an expansion and deletes one with its items after one confirmation, storing each change at once', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit “Harbr”' }));
    fireEvent.change(screen.getByDisplayValue('Harbr'), { target: { value: 'Harbor' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByLabelText('Harbor')).toBeChecked());
    expect(onOptionsChange).toHaveBeenLastCalledWith({
        type: 'save', options: [{ id: 'harbor', name: 'Harbor' }, { id: 'dragon', name: 'Dragon' }],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit “Dragon”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Its 2 items will be deleted with “Dragon”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByLabelText('Dragon')).not.toBeInTheDocument());
    expect(onOptionsChange).toHaveBeenLastCalledWith({ type: 'delete', id: 'dragon' });
});

it('keeps the list unchanged when the change could not be stored', async () => {
    render(<Harness onOptionsChange={async () => false} />);
    fireEvent.change(screen.getByPlaceholderText('Module name'), { target: { value: 'Winter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add module' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add module' })).not.toBeDisabled());
    expect(screen.queryByLabelText('Winter')).not.toBeInTheDocument();
});

it('deletes an expansion without items at once and offers no exclusive-group field', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Edit “Harbr”' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByLabelText('Harbr')).not.toBeInTheDocument());
    expect(onOptionsChange).toHaveBeenLastCalledWith({ type: 'delete', id: 'harbor' });
});

it('marks an expansion as part of the base game', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit “Dragon”' }));
    fireEvent.click(screen.getByLabelText(/Part of the base game/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Base', { selector: 'span' })).toBeInTheDocument());
    expect(onOptionsChange).toHaveBeenLastCalledWith({
        type: 'save', options: [{ id: 'harbor', name: 'Harbr' }, { id: 'dragon', name: 'Dragon', inBase: true }],
    });
});

it('moves a module up or down and stores the new order at once', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    expect(screen.getByRole('button', { name: 'Move “Harbr” up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move “Dragon” down' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move “Dragon” up' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move “Dragon” up' })).toBeDisabled());
    expect(onOptionsChange).toHaveBeenLastCalledWith({
        type: 'save', options: [{ id: 'dragon', name: 'Dragon' }, { id: 'harbor', name: 'Harbr' }],
    });
    expect(screen.getByLabelText('Harbr')).toBeChecked();
});
