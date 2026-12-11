import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../../i18n';
import ColumnModePicker, { type ColumnModeAssignment, type ModeOptionsChange } from './ColumnModePicker';

beforeEach(() => localStorage.setItem('app_language', 'en'));

function Harness({ onOptionsChange, onToggle = () => undefined }: { onOptionsChange: (change: ModeOptionsChange) => Promise<boolean>; onToggle?: () => void }) {
    const [assignment, setAssignment] = useState<ColumnModeAssignment>({
        options: [{ id: 'harbor', name: 'Harbr' }, { id: 'dragon', name: 'Dragon' }], requiredModeIds: ['harbor'],
    });
    return <LanguageProvider>
        <ColumnModePicker assignment={assignment} open onToggle={onToggle} onChange={setAssignment}
            onOptionsChange={onOptionsChange} countRows={id => id === 'dragon' ? 2 : 0} />
    </LanguageProvider>;
}

it('renames a module in place and deletes one with its items after one confirmation, storing each change at once', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);

    const name = screen.getByRole('textbox', { name: 'Name of “Harbr”' });
    fireEvent.change(name, { target: { value: 'Harbor' } });
    expect(onOptionsChange).not.toHaveBeenCalled();
    fireEvent.blur(name);
    await waitFor(() => expect(screen.getByLabelText('Harbor')).toBeChecked());
    expect(onOptionsChange).toHaveBeenLastCalledWith({
        type: 'save', options: [{ id: 'harbor', name: 'Harbor' }, { id: 'dragon', name: 'Dragon' }],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete “Dragon”' }));
    expect(screen.getByText('Its 2 items will be deleted with “Dragon”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByLabelText('Dragon')).not.toBeInTheDocument());
    expect(onOptionsChange).toHaveBeenLastCalledWith({ type: 'delete', id: 'dragon' });
});

it('puts back the stored name when the typed one is taken', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    const name = screen.getByRole('textbox', { name: 'Name of “Harbr”' });
    fireEvent.change(name, { target: { value: 'Dragon' } });
    fireEvent.blur(name);
    expect(screen.getByRole('alert')).toHaveTextContent('A module with that name already exists.');
    expect(name).toHaveValue('Harbr');
    expect(onOptionsChange).not.toHaveBeenCalled();
});

it('keeps the list unchanged when the change could not be stored', async () => {
    render(<Harness onOptionsChange={async () => false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add module' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add module' })).not.toBeDisabled());
    expect(screen.queryByLabelText('Module 3')).not.toBeInTheDocument();
});

it('deletes a module without items at once', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Harbr”' }));
    await waitFor(() => expect(screen.queryByLabelText('Harbr')).not.toBeInTheDocument());
    expect(onOptionsChange).toHaveBeenLastCalledWith({ type: 'delete', id: 'harbor' });
});

it('marks a module as part of the base game with one tap', async () => {
    const onOptionsChange = vi.fn(async () => true);
    const { container } = render(<Harness onOptionsChange={onOptionsChange} />);
    const dragonRow = document.body.querySelector<HTMLElement>('[data-drag-id="dragon"]')!;
    const toggle = within(dragonRow).getByRole('button', { name: 'Base' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute('aria-pressed', 'true'));
    expect(onOptionsChange).toHaveBeenLastCalledWith({
        type: 'save', options: [{ id: 'harbor', name: 'Harbr' }, { id: 'dragon', name: 'Dragon', inBase: true }],
    });
});

it('reorders modules by dragging a handle and stores the new order once on release', async () => {
    const onOptionsChange = vi.fn(async () => true);
    const { container } = render(<Harness onOptionsChange={onOptionsChange} />);
    document.body.querySelectorAll<HTMLElement>('[data-drag-id]').forEach((row, index) => {
        row.getBoundingClientRect = () => ({ top: index * 40, height: 40, bottom: index * 40 + 40 }) as DOMRect;
    });
    const handle = screen.getByRole('button', { name: 'Drag to reorder “Dragon”' });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 60 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 10 });
    expect(onOptionsChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 10 });
    await waitFor(() => expect(onOptionsChange).toHaveBeenCalledExactlyOnceWith({
        type: 'save', options: [{ id: 'dragon', name: 'Dragon' }, { id: 'harbor', name: 'Harbr' }],
    }));
    const names = [...document.body.querySelectorAll<HTMLElement>('[data-drag-id]')].map(row => row.dataset.dragId);
    expect(names).toEqual(['dragon', 'harbor']);
    expect(screen.getByLabelText('Harbr')).toBeChecked();
});

it('keeps scrolling the module list while a held row rests near its bottom edge', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    try {
        const { container } = render(<Harness onOptionsChange={vi.fn(async () => true)} />);
        const box = document.body.querySelector<HTMLElement>('[data-drag-scroll]')!;
        box.getBoundingClientRect = () => ({ top: 0, bottom: 200, height: 200 }) as DOMRect;
        let scrolled = 0;
        Object.defineProperty(box, 'scrollTop', { get: () => scrolled, set: (value: number) => { scrolled = Math.min(20, Math.max(0, value)); } });
        const handle = screen.getByRole('button', { name: 'Drag to reorder “Harbr”' });
        fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 20 });
        fireEvent.pointerMove(handle, { pointerId: 1, clientY: 190 });
        // The finger now stays still; each frame scrolls further until the list ends.
        for (let i = 0; i < 10 && frames.length; i++) frames.shift()!(0);
        expect(scrolled).toBe(20);
        expect(frames).toHaveLength(0);
        fireEvent.pointerUp(handle, { pointerId: 1, clientY: 190 });
    } finally {
        vi.unstubAllGlobals();
    }
});

it('does not scroll when a row pressed inside an edge zone only jitters, but does once it is dragged toward that edge', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    try {
        const { container } = render(<Harness onOptionsChange={vi.fn(async () => true)} />);
        const box = document.body.querySelector<HTMLElement>('[data-drag-scroll]')!;
        box.getBoundingClientRect = () => ({ top: 0, bottom: 200, height: 200 }) as DOMRect;
        let scrolled = 0;
        Object.defineProperty(box, 'scrollTop', { get: () => scrolled, set: (value: number) => { scrolled = Math.min(20, Math.max(0, value)); } });
        frames.length = 0; // The popup's own positioning frame on open.
        const handle = screen.getByRole('button', { name: 'Drag to reorder “Dragon”' });
        fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 188 });
        fireEvent.pointerMove(handle, { pointerId: 1, clientY: 194 });
        fireEvent.pointerMove(handle, { pointerId: 1, clientY: 183 });
        expect(frames).toHaveLength(0);
        fireEvent.pointerMove(handle, { pointerId: 1, clientY: 204 });
        for (let i = 0; i < 10 && frames.length; i++) frames.shift()!(0);
        expect(scrolled).toBe(20);
        fireEvent.pointerUp(handle, { pointerId: 1, clientY: 204 });
    } finally {
        vi.unstubAllGlobals();
    }
});

it('shows an item as always shown until a module is ticked, and clears the modules when that is ticked again', () => {
    render(<Harness onOptionsChange={vi.fn(async () => true)} />);
    const always = screen.getByRole('checkbox', { name: 'Always shown' });
    expect(always).not.toBeChecked();
    fireEvent.click(always);
    expect(always).toBeChecked();
    expect(screen.getByLabelText('Harbr')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Dragon'));
    expect(always).not.toBeChecked();
});

it('adds a group with one tap, folds the other groups, and sets the group from its title row', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    const name = await screen.findByRole('textbox', { name: 'Name of group “Group 1”' });
    await waitFor(() => expect(name).toHaveFocus());
    fireEvent.change(name, { target: { value: 'Sea' } });
    fireEvent.blur(name);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name of group “Sea”' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Show or hide “Sea”' })).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Add a module to “Sea”' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name of “Module 4”' })).toHaveFocus());
    const saved = () => (onOptionsChange.mock.lastCall as unknown as [{ options: { name: string; group?: string }[] }])[0].options;
    expect(saved().map(option => [option.name, option.group])).toEqual([
        ['Harbr', undefined], ['Dragon', undefined], ['Module 3', 'Sea'], ['Module 4', 'Sea'],
    ]);

    const pick = screen.getByRole('textbox', { name: 'How many of “Sea” per game' });
    fireEvent.change(pick, { target: { value: '2' } });
    fireEvent.blur(pick);
    await waitFor(() => expect(saved().filter(option => option.group).every(option => (option as { groupPick?: number }).groupPick === 2)).toBe(true));
    fireEvent.click(screen.getByRole('checkbox', { name: '“Sea” can be left unused' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: '“Sea” can be left unused' })).toBeChecked());

    fireEvent.click(screen.getByRole('button', { name: 'Show or hide “Sea”' }));
    expect(screen.queryByRole('textbox', { name: 'Name of “Module 4”' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show or hide “Sea”' })).toHaveAttribute('title', '1 ticked');
    expect(screen.getByRole('textbox', { name: 'How many of “Sea” per game' })).toHaveValue('2');

    fireEvent.click(screen.getByRole('button', { name: 'Dissolve “Sea” (keeps the modules)' }));
    await waitFor(() => expect(saved().map(option => option.group)).toEqual([undefined, undefined, undefined, undefined]));
    expect(screen.getByRole('checkbox', { name: 'Module 4' })).toBeInTheDocument();
});

it('closes when tapping outside the panel or its close button', () => {
    const onToggle = vi.fn();
    render(<Harness onOptionsChange={vi.fn(async () => true)} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('dialog', { name: 'Modules' }).parentElement!);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Always shown' }));
    expect(onToggle).toHaveBeenCalledTimes(2);
});
it('adds a module with one tap and puts the cursor in its name, ready to be typed over', async () => {
    const onOptionsChange = vi.fn(async () => true);
    render(<Harness onOptionsChange={onOptionsChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add module' }));
    const name = await screen.findByRole('textbox', { name: 'Name of “Module 3”' });
    await waitFor(() => expect(name).toHaveFocus());
    expect(screen.getByRole('checkbox', { name: 'Module 3' })).toBeChecked();
    fireEvent.change(name, { target: { value: 'Winter' } });
    fireEvent.blur(name);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Winter' })).toBeInTheDocument());
});
