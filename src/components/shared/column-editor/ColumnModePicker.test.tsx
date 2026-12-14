import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { _resetActiveCountForTesting } from '../../../hooks/useModalBackHandler';
import { LanguageProvider } from '../../../i18n';
import ColumnModePicker, { type ColumnModeAssignment } from './ColumnModePicker';

beforeEach(() => localStorage.setItem('app_language', 'en'));

function Harness({ onEdit, onToggle = () => undefined }: { onEdit?: (assignment: ColumnModeAssignment) => void; onToggle?: () => void }) {
    const [assignment, setAssignment] = useState<ColumnModeAssignment>({
        options: [{ id: 'harbor', name: 'Harbr' }, { id: 'dragon', name: 'Dragon' }], requiredModeIds: ['harbor'],
    });
    return <LanguageProvider>
        <ColumnModePicker assignment={assignment} open onToggle={onToggle} onChange={next => { onEdit?.(next); setAssignment(next); }}
            countRows={id => id === 'dragon' ? 2 : 0} />
    </LanguageProvider>;
}

it('renames a module in place and deletes one with its items after one confirmation', async () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} />);

    const name = screen.getByRole('textbox', { name: 'Name of “Harbr”' });
    fireEvent.change(name, { target: { value: 'Harbor' } });
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.blur(name);
    await waitFor(() => expect(screen.getByLabelText('Harbor')).toBeChecked());
    expect(onEdit).toHaveBeenLastCalledWith({
        options: [{ id: 'harbor', name: 'Harbor' }, { id: 'dragon', name: 'Dragon' }], requiredModeIds: ['harbor'],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete “Dragon”' }));
    expect(screen.getByText('Its 2 items will be deleted with “Dragon”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByLabelText('Dragon')).not.toBeInTheDocument());
    expect(onEdit).toHaveBeenLastCalledWith({ options: [{ id: 'harbor', name: 'Harbor' }], requiredModeIds: ['harbor'] });
});

it('puts back the stored name when the typed one is taken', async () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} />);
    const name = screen.getByRole('textbox', { name: 'Name of “Harbr”' });
    fireEvent.change(name, { target: { value: 'Dragon' } });
    fireEvent.blur(name);
    expect(screen.getByRole('alert')).toHaveTextContent('A module with that name already exists.');
    expect(name).toHaveValue('Harbr');
    expect(onEdit).not.toHaveBeenCalled();
});

it('deletes a module without items at once', async () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Harbr”' }));
    await waitFor(() => expect(screen.queryByLabelText('Harbr')).not.toBeInTheDocument());
    expect(onEdit).toHaveBeenLastCalledWith({ options: [{ id: 'dragon', name: 'Dragon' }], requiredModeIds: [] });
});

it('keeps legacy independent defaults without offering a default switch', () => {
    const options = [{ id: 'dragon', name: 'Dragon', inBase: true }];
    const onChange = vi.fn();
    render(<LanguageProvider><ColumnModePicker open onToggle={() => undefined} onChange={onChange}
        assignment={{ options, requiredModeIds: [] }} /></LanguageProvider>);
    expect(screen.queryByRole('button', { name: 'Default' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Dragon'));
    expect(onChange).toHaveBeenCalledWith({ options, requiredModeIds: ['dragon'] });
});

it('reorders modules by dragging a handle and stores the new order once on release', async () => {
    const onEdit = vi.fn();
    const { container } = render(<Harness onEdit={onEdit} />);
    document.body.querySelectorAll<HTMLElement>('[data-drag-id]').forEach((row, index) => {
        row.getBoundingClientRect = () => ({ top: index * 40, height: 40, bottom: index * 40 + 40 }) as DOMRect;
    });
    const handle = screen.getByRole('button', { name: 'Drag to reorder “Dragon”' });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 60 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 10 });
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 10 });
    await waitFor(() => expect(onEdit).toHaveBeenCalledExactlyOnceWith({
        options: [{ id: 'dragon', name: 'Dragon' }, { id: 'harbor', name: 'Harbr' }], requiredModeIds: ['harbor'],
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
        const { container } = render(<Harness />);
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
        const { container } = render(<Harness />);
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

it('makes an item independent when its last module is unchecked', () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} />);
    expect(screen.queryByLabelText('Always shown')).toBeNull();
    fireEvent.click(screen.getByLabelText('Harbr'));
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ requiredModeIds: [] }));
});

it('adds a group with one tap, folds the other groups, and sets the group from its title row', async () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    const name = await screen.findByRole('textbox', { name: 'Name of group “Group 1”' });
    await waitFor(() => expect(name).toHaveFocus());
    fireEvent.change(name, { target: { value: 'Sea' } });
    fireEvent.blur(name);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name of group “Sea”' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Show or hide “Sea”' })).toHaveAttribute('aria-expanded', 'true');

    const addToSea = screen.getByRole('button', { name: 'Add a module to “Sea”' });
    expect(addToSea).toHaveTextContent('Add module');
    fireEvent.click(addToSea);
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name of “Module 4”' })).toHaveFocus());
    const saved = () => (onEdit.mock.lastCall as unknown as [{ options: { name: string; group?: string }[] }])[0].options;
    expect(saved().map(option => [option.name, option.group])).toEqual([
        ['Harbr', undefined], ['Dragon', undefined], ['Module 3', 'Sea'], ['Module 4', 'Sea'],
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Settings for “Sea”' }));
    const panel = within(screen.getByRole('dialog', { name: 'Settings for “Sea”' }));
    const pick = (n: number) => panel.getByRole('button', { name: n === 1 ? '1 button' : '2 buttons' });
    expect(pick(1)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(pick(2));
    await waitFor(() => expect(saved().filter(option => option.group).every(option => (option as { groupPick?: number }).groupPick === 2)).toBe(true));
    expect(screen.queryByLabelText('“Sea” can be left unused')).toBeNull();
    const first = panel.getByLabelText('Module 3');
    const second = panel.getByLabelText('Module 4');
    fireEvent.click(first);
    fireEvent.click(second);
    expect(first).toBeChecked();
    expect(second).toBeChecked();
    fireEvent.click(pick(1));
    expect(first).toBeChecked();
    expect(second).not.toBeChecked();
    fireEvent.click(second);
    expect(first).not.toBeChecked();
    expect(second).toBeChecked();
    fireEvent.click(pick(2));
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    fireEvent.click(panel.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show or hide “Sea”' }));
    expect(screen.queryByRole('textbox', { name: 'Name of “Module 4”' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a module to “Sea”' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show or hide “Sea”' })).toHaveAttribute('title', '1 ticked');
    fireEvent.click(screen.getByText('Defaults: Module 4'));
    expect(screen.getByRole('button', { name: '2 buttons' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '1 button' }));
    expect(screen.getByText('1/1')).toBeInTheDocument();
    const settings = screen.getByRole('dialog', { name: 'Settings for “Sea”' });
    expect(within(settings).getByText('Number of buttons for “Sea”')).toBeInTheDocument();
    fireEvent.click(settings.parentElement!);
    expect(settings).not.toBeInTheDocument();
    expect(screen.getByText('1 button')).toBeInTheDocument();
    expect(screen.getByText('Defaults: Module 4')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dissolve “Sea” (keeps the modules)' }));
    await waitFor(() => expect(saved().map(option => option.group)).toEqual([undefined, undefined, undefined, undefined]));
    expect(screen.getByRole('checkbox', { name: 'Module 4' })).toBeChecked();
    expect(saved().some(option => 'inBase' in option)).toBe(false);
});

it.each([[3, 1], [8, 4], [2, 5], [13, 6]])('offers counts for %i members with %i configured buttons', (size, groupPick) => {
    const options = Array.from({ length: size }, (_, i) => ({
        id: String(i), name: String(i), group: 'Sea', groupPick,
    }));
    render(<LanguageProvider><ColumnModePicker open assignment={{ options, requiredModeIds: [] }}
        onToggle={vi.fn()} onChange={vi.fn()} /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Settings for “Sea”' }));
    const panel = within(screen.getByRole('dialog', { name: 'Settings for “Sea”' }));
    const counts = panel.getAllByRole('button', { name: /^\d+ buttons?$/ });
    expect(counts.map(button => Number(button.textContent))).toEqual(options.map((_, index) => index + 1));
    expect(panel.getByRole('button', { pressed: true })).toHaveTextContent(String(Math.min(size, groupPick)));
    if (size === 13) {
        expect(counts[0].style.gridColumn).toBe('1 / span 2');
        expect(counts[5].style.gridColumn).toBe('2 / span 2');
        expect(counts[9].style.gridColumn).toBe('2 / span 2');
    }
});

it('keeps the smaller count after deleting a member and adding another', () => {
    function Group() {
        const [assignment, setAssignment] = useState<ColumnModeAssignment>({
            options: ['A', 'B', 'C'].map(name => ({ id: name, name, group: 'Sea', groupPick: 3 })),
            requiredModeIds: ['A'],
        });
        return <LanguageProvider><ColumnModePicker open assignment={assignment} onChange={setAssignment}
            onToggle={() => undefined} /></LanguageProvider>;
    }
    render(<Group />);
    fireEvent.click(screen.getByLabelText('Delete “C”'));
    expect(screen.getByText('2 buttons')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Add a module to “Sea”'));
    expect(screen.getByText('2 buttons')).toBeInTheDocument();
});

it('allows fewer defaults than the limit and locks only unchecked choices at capacity', () => {
    function Group() {
        const [assignment, setAssignment] = useState<ColumnModeAssignment>({
            options: ['A', 'B', 'C'].map(name => ({ id: name, name, group: 'Sea', groupPick: 2 })),
            requiredModeIds: [],
        });
        return <LanguageProvider><ColumnModePicker open assignment={assignment} onChange={setAssignment}
            onToggle={() => undefined} /></LanguageProvider>;
    }
    render(<Group />);
    const trigger = screen.getByText('Defaults: None');
    trigger.focus();
    fireEvent.click(trigger);
    const panel = within(screen.getByRole('dialog', { name: 'Settings for “Sea”' }));
    fireEvent.click(panel.getByLabelText('A'));
    fireEvent.click(panel.getByLabelText('B'));
    expect(panel.getByLabelText('C')).toBeDisabled();
    expect(panel.getByText('Uncheck one to switch')).toBeInTheDocument();
    fireEvent.click(panel.getByLabelText('A'));
    expect(panel.getByLabelText('C')).toBeEnabled();
    expect(panel.queryByText('Uncheck one to switch')).toBeNull();
    const last = panel.getByLabelText('C');
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(panel.getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: 'Settings for “Sea”' })).toBeNull();
    expect(screen.getByText('Defaults: B')).toBeInTheDocument();
});

it('closes when tapping outside the panel or its close button', () => {
    const onToggle = vi.fn();
    render(<Harness onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('dialog', { name: 'Modules' }).parentElement!);
    fireEvent.click(screen.getByLabelText('Harbr'));
    expect(onToggle).toHaveBeenCalledTimes(2);
});
it('adds a module with one tap and puts the cursor in its name, ready to be typed over', async () => {
    const onEdit = vi.fn();
    render(<Harness onEdit={onEdit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add module' }));
    const name = await screen.findByRole('textbox', { name: 'Name of “Module 3”' });
    await waitFor(() => expect(name).toHaveFocus());
    expect(screen.getByRole('checkbox', { name: 'Module 3' })).toBeChecked();
    fireEvent.change(name, { target: { value: 'Winter' } });
    fireEvent.blur(name);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Winter' })).toBeInTheDocument());
});

it('keeps a name still being typed when Back closes the panel', async () => {
    _resetActiveCountForTesting();
    const onEdit = vi.fn();
    const onToggle = vi.fn();
    render(<Harness onEdit={onEdit} onToggle={onToggle} />);
    // Back is listened to only once the panel has settled.
    await act(() => new Promise(resolve => setTimeout(resolve, 350)));
    const name = screen.getByRole('textbox', { name: 'Name of “Harbr”' });
    act(() => name.focus());
    fireEvent.change(name, { target: { value: 'Harbor' } });
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    expect(onToggle).toHaveBeenCalledOnce();
    expect(onEdit).toHaveBeenCalledExactlyOnceWith({
        options: [{ id: 'harbor', name: 'Harbor' }, { id: 'dragon', name: 'Dragon' }], requiredModeIds: ['harbor'],
    });
});

it('carries out a tap made straight after typing a name, along with the new name', () => {
    render(<Harness />);
    const type = (from: string, to: string) => {
        const name = screen.getByRole('textbox', { name: `Name of “${from}”` });
        act(() => name.focus());
        fireEvent.change(name, { target: { value: to } });
        act(() => name.blur());
    };
    type('Harbr', 'Harbor');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Dragon' }));
    expect(screen.getByRole('checkbox', { name: 'Harbor' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Dragon' })).toBeChecked();
    type('Harbor', 'Port');
    fireEvent.click(screen.getByRole('button', { name: 'Add module' }));
    expect(screen.getByRole('checkbox', { name: 'Port' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Module 3' })).toBeChecked();
});

it('says so when a group is given the name of another group', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add group' }));
    const name = screen.getByRole('textbox', { name: 'Name of group “Group 2”' });
    fireEvent.change(name, { target: { value: 'Group 1' } });
    fireEvent.blur(name);
    expect(screen.getByRole('alert')).toHaveTextContent('A group with that name already exists.');
    expect(name).toHaveValue('Group 2');
    fireEvent.change(name, { target: { value: 'Sea' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
