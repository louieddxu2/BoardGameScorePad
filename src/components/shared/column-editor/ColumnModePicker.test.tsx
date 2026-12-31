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

it('renames a module in place and confirms that removing a module keeps its items', async () => {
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
    expect(screen.getByText('Deleting “Dragon” keeps the other affected items (2). Items with no remaining module requirements will always be shown.')).toBeInTheDocument();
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

    const count = screen.getByRole('button', { name: 'Number of buttons for “Sea”' });
    const pick = (n: number) => {
        fireEvent.click(count);
        fireEvent.click(screen.getByRole('button', { name: n === 1 ? '1 button' : '2 buttons' }));
    };
    expect(count).toHaveTextContent('1 button');
    pick(2);
    expect(count).toHaveTextContent('2 buttons');
    fireEvent.click(screen.getByText('Defaults: None'));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByLabelText('Delete “Module 3”')).toBeNull();
    expect(screen.queryByLabelText('Name of “Module 3”')).toBeNull();
    const first = screen.getByLabelText('Module 3');
    const second = screen.getByLabelText('Module 4');
    fireEvent.click(first);
    fireEvent.click(second);
    expect(first).toBeChecked();
    expect(second).toBeChecked();
    pick(1);
    expect(first).toBeChecked();
    expect(second).not.toBeChecked();
    fireEvent.click(second);
    expect(first).not.toBeChecked();
    expect(second).toBeChecked();
    pick(2);
    fireEvent.click(screen.getByText('Starting defaults 1/2'));
    expect(screen.getByLabelText('Delete “Module 3”')).toBeInTheDocument();
    expect(screen.getByLabelText('Module 4')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Show or hide “Sea”' }));
    expect(screen.queryByRole('textbox', { name: 'Name of “Module 4”' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a module to “Sea”' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show or hide “Sea”' })).toHaveAttribute('title', '1 ticked');
    fireEvent.click(screen.getByText('Defaults: Module 4'));
    expect(screen.getByText('Starting defaults 1/2')).toBeInTheDocument();
    pick(1);
    expect(screen.getByText('Starting defaults 1/1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show or hide “Sea”' }));
    expect(screen.getByText('Defaults: Module 4')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dissolve “Sea” (keeps the modules)' }));
    await waitFor(() => expect(saved().map(option => option.group)).toEqual([undefined, undefined, undefined, undefined]));
    expect(screen.getByRole('checkbox', { name: 'Module 4' })).toBeChecked();
    expect(saved().some(option => 'inBase' in option)).toBe(false);
});

it('keeps both requirements when dragging a checked module into a checked group', () => {
    const onChange = vi.fn();
    const options = [{ id: 'b', name: 'B' }, { id: 'a', name: 'A', group: 'Sea' }];
    render(<LanguageProvider><ColumnModePicker open assignment={{ options, requiredModeIds: ['a', 'b'] }}
        onToggle={vi.fn()} onChange={onChange} /></LanguageProvider>);
    document.body.querySelectorAll<HTMLElement>('[data-drag-id]').forEach((row, index) => {
        row.getBoundingClientRect = () => ({ top: index * 40, height: 40, bottom: index * 40 + 40 }) as DOMRect;
    });
    const handle = screen.getByRole('button', { name: 'Drag to reorder “B”' });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 20 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 75 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 75 });
    expect(onChange).toHaveBeenCalledWith({
        options: expect.arrayContaining(['a', 'b'].map(id => expect.objectContaining({ id, group: 'Sea', groupPick: 2 }))),
        requiredModeIds: expect.arrayContaining(['a', 'b']),
    });
});

it('limits counts by the largest single requirement, not the union of different rows', () => {
    const options = ['A', 'B', 'C'].map(id => ({ id, name: id, group: 'Sea' }));
    const view = (otherRequirements: string[][]) => <LanguageProvider><ColumnModePicker open
        assignment={{ options, requiredModeIds: ['C'] }} otherRequirements={otherRequirements}
        onToggle={vi.fn()} onChange={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(view([['A', 'B', 'removed'], ['C']]));
    const trigger = screen.getByRole('button', { name: 'Number of buttons for “Sea”' });
    expect(trigger).toHaveTextContent('2 buttons');
    fireEvent.click(trigger);
    expect(screen.queryByRole('button', { name: '1 button' })).toBeNull();
    expect(screen.getByRole('button', { name: '2 buttons' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: '3 buttons' }));
    rerender(view([['A'], ['B'], ['A', 'removed']]));
    fireEvent.click(trigger);
    expect(screen.getByRole('button', { name: '1 button' })).toBeInTheDocument();
});

it.each([[3, 1], [8, 4], [2, 5], [13, 6]])('offers counts for %i members with %i configured buttons', (size, groupPick) => {
    const options = Array.from({ length: size }, (_, i) => ({
        id: String(i), name: String(i), group: 'Sea', groupPick,
    }));
    render(<LanguageProvider><ColumnModePicker open assignment={{ options, requiredModeIds: [] }}
        onToggle={vi.fn()} onChange={vi.fn()} /></LanguageProvider>);
    const trigger = screen.getByRole('button', { name: 'Number of buttons for “Sea”' });
    const nearBottom = size === 13;
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(120, nearBottom ? window.innerHeight - 60 : 50, 96, 40));
    fireEvent.click(trigger);
    const counts = screen.getAllByRole('button', { name: /^\d+ buttons?$/ });
    expect(counts[0].parentElement!.style[nearBottom ? 'bottom' : 'top']).toBe(nearBottom ? '68px' : '98px');
    expect(counts[0].parentElement!.style.width).toBe('136px');
    const panel = trigger.closest('[role="dialog"]')!;
    expect(Number(counts[0].parentElement!.style.zIndex)).toBeGreaterThan(Number(panel.parentElement!.style.zIndex));
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 70, 96, 40));
    fireEvent.scroll(panel);
    expect(counts[0].parentElement!.style.top).toBe('118px');
    expect(counts.map(button => parseInt(button.textContent!, 10))).toEqual(options.map((_, index) => index + 1));
    expect(document.activeElement).toBe(counts[Math.min(size, groupPick) - 1]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole('button', { name: '1 button' })).toBeNull();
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
    const panel = within(screen.getByRole('dialog', { name: 'Modules' }));
    fireEvent.click(panel.getByLabelText('A'));
    fireEvent.click(panel.getByLabelText('B'));
    expect(panel.getByLabelText('C')).toBeDisabled();
    expect(panel.getByText('Starting defaults 2/2')).toBeInTheDocument();
    expect(panel.queryByLabelText('Add a module to “Sea”')).toBeNull();
    fireEvent.click(panel.getByLabelText('A'));
    expect(panel.getByLabelText('C')).toBeEnabled();
    expect(panel.getByLabelText('B')).toBeChecked();
    fireEvent.click(panel.getByText('Starting defaults 1/2'));
    expect(screen.getByText('Defaults: B')).toBeInTheDocument();
    expect(panel.getByLabelText('Show or hide “Sea”')).toHaveAttribute('aria-expanded', 'true');
});

it('slides the open group left and back once, without replaying on selection', () => {
    const animate = vi.fn();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
    try {
        function Group() {
            const [assignment, setAssignment] = useState<ColumnModeAssignment>({
                options: [{ id: 'a', name: 'Forest', group: 'Land' }, { id: 'b', name: 'Sea' }],
                requiredModeIds: ['a'],
            });
            return <LanguageProvider><ColumnModePicker open assignment={assignment} onChange={setAssignment}
                onToggle={vi.fn()} /></LanguageProvider>;
        }
        render(<Group />);
        fireEvent.click(screen.getByText('Defaults: None'));
        expect(animate.mock.calls[0][0][0].transform).toBe('translateX(2rem)');
        fireEvent.click(screen.getByLabelText('Forest'));
        expect(animate).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByText('Starting defaults 1/1'));
        expect(animate.mock.calls[1][0][0].transform).toBe('translateX(-2rem)');
        expect(animate).toHaveBeenCalledTimes(2);
    } finally {
        if (original) Object.defineProperty(Element.prototype, 'animate', original);
        else Reflect.deleteProperty(Element.prototype, 'animate');
    }
});

it.each([0, 12, 45])('handles a group extending %i pixels below the panel', overflow => {
    const options = [{ id: 'a', group: 'Land', name: 'Forest' }];
    render(<LanguageProvider><ColumnModePicker open assignment={{ options, requiredModeIds: ['a'] }}
        onToggle={vi.fn()} onChange={vi.fn()} /></LanguageProvider>);
    const trigger = screen.getByText('Defaults: None');
    const header = trigger.closest('[data-drag-id]')!;
    const box = trigger.closest<HTMLElement>('[data-drag-scroll]')!;
    Object.defineProperty(header, 'offsetTop', { value: 240 });
    Object.defineProperties(box, { scrollHeight: { value: 600 }, clientHeight: { value: 300 } });
    box.scrollTop = 55;
    box.scrollTo = vi.fn();
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(311 + overflow);
    const motion = { pause: vi.fn(), play: vi.fn(), onfinish: vi.fn() };
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: () => motion });
    try {
        fireEvent.click(trigger);
        if (overflow <= 12) {
            expect(box.scrollTo).not.toHaveBeenCalled();
            expect(motion.pause).not.toHaveBeenCalled();
        } else {
            expect(box.scrollTo).toHaveBeenCalledWith({ top: 232, behavior: 'smooth' });
            expect(motion.pause).toHaveBeenCalledOnce();
            expect(motion.play).not.toHaveBeenCalled();
            box.scrollTop = 232;
            fireEvent(box, new Event('scrollend'));
            expect(motion.play).toHaveBeenCalledOnce();
            fireEvent.click(screen.getByText('Starting defaults 0/1'));
            expect(box.scrollTo).toHaveBeenCalledOnce();
            motion.onfinish();
            expect(box.scrollTo).toHaveBeenCalledOnce();
        }
    } finally {
        if (original) Object.defineProperty(Element.prototype, 'animate', original);
        else Reflect.deleteProperty(Element.prototype, 'animate');
        offset.mockRestore();
        height.mockRestore();
    }
});

it('keeps the edited group open at the current scroll position after leaving defaults', () => {
    const options = [{ id: 'a', group: 'Land', name: 'Forest', inBase: true },
        { id: 'b', group: 'Sea', name: 'Harbor' }];
    render(<LanguageProvider><ColumnModePicker open assignment={{ options, requiredModeIds: ['a'] }}
        onToggle={vi.fn()} onChange={vi.fn()} /></LanguageProvider>);
    const trigger = screen.getByText('Defaults: None');
    const header = trigger.closest('[data-drag-id]')!;
    const box = trigger.closest<HTMLElement>('[data-drag-scroll]')!;
    Object.defineProperty(header, 'offsetTop', { value: 240 });
    Object.defineProperties(box, { scrollHeight: { value: 500 }, clientHeight: { value: 300 } });
    box.scrollTop = 55;
    box.scrollTo = vi.fn(({ top }) => { box.scrollTop = top; });
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(380);
    try {
        fireEvent.click(trigger);
    } finally {
        offset.mockRestore();
    }
    expect(box.scrollTop).toBe(200);
    expect(screen.getByLabelText('Harbor')).toHaveClass('accent-brand-primary');
    expect(screen.queryByLabelText('Forest')).toBeNull();
    box.scrollTop = 175;
    fireEvent.click(screen.getByText('Starting defaults 0/1'));
    expect(box.scrollTop).toBe(175);
    expect(screen.queryByLabelText('Forest')).toBeNull();
    expect(screen.getByLabelText('Harbor')).not.toBeChecked();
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

it('selects the whole name when a module or group name is entered', () => {
    render(<LanguageProvider><ColumnModePicker open onToggle={() => undefined} onChange={() => undefined}
        assignment={{ options: [{ id: 'a', name: 'Side A', group: 'Board' }, { id: 'x', name: 'Other' }], requiredModeIds: [] }} /></LanguageProvider>);
    for (const label of ['Name of group “Board”', 'Name of “Other”']) {
        const field = screen.getByRole<HTMLInputElement>('textbox', { name: label });
        fireEvent.focus(field);
        expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe(field.value);
    }
});

it('lifts a dragged group under the finger and marks where it will land', async () => {
    const onChange = vi.fn();
    render(<LanguageProvider><ColumnModePicker open onToggle={() => undefined} onChange={onChange}
        assignment={{ options: [{ id: 'a', name: 'Side A', group: 'Board' }, { id: 'x', name: 'Other' }, { id: 'y', name: 'Third' }], requiredModeIds: [] }} /></LanguageProvider>);
    const rows = () => [...document.body.querySelectorAll<HTMLElement>('[data-drag-id]')];
    rows().forEach(row => {
        row.getBoundingClientRect = () => { const top = rows().indexOf(row) * 40; return { top, height: 40, bottom: top + 40 } as DOMRect; };
    });
    const slot = rows()[0];
    const held = slot.firstElementChild as HTMLElement;
    const handle = screen.getByRole('button', { name: 'Drag to reorder “Board”' });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientY: 10 });
    expect(slot.className).toContain('outline-dashed');
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 25 });
    expect(held.style.transform).toBe('translateY(15px)');
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 70 });
    // The place moved down one row (40px); the row itself stays with the finger (60px from the start).
    expect(rows().indexOf(slot)).toBe(1);
    expect(held.style.transform).toBe('translateY(20px)');
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 70 });
    await waitFor(() => expect(slot.className).not.toContain('outline-dashed'));
    expect(held.style.transform).toBe('');
    expect(onChange.mock.calls[0][0].options.map((option: { id: string }) => option.id)).toEqual(['x', 'a', 'y']);
});
