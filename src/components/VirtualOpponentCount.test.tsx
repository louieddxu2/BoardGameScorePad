import 'fake-indexeddb/auto';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { LanguageContext } from '../i18n';
import { db } from '../db';
import { useSoloOpponents, VirtualOpponentCount } from './VirtualOpponentCount';

function Panel({ id }: { id: string }) {
    const opponents = useSoloOpponents(id);
    return (
        <LanguageContext.Provider value={{ language: 'zh-TW', setLanguage: () => {} }}>
            <VirtualOpponentCount {...opponents} />
        </LanguageContext.Provider>
    );
}

it('keeps the count of the built-in board an edited board came from until it has its own', async () => {
    await db.templatePrefs.bulkPut([
        { templateId: 'builtin', lastSoloOpponentCount: 3, updatedAt: 1 },
        { templateId: 'edited', defaultScoringRule: 'HIGHEST_WINS', updatedAt: 2 },
    ]);
    await db.templates.put({ id: 'edited', name: 'Edited', sourceTemplateId: 'builtin', columns: [], createdAt: 1 });
    const view = render(<Panel id="edited" />);
    await waitFor(() => expect(view.getByRole('button').textContent).toBe('3'));
    await db.templatePrefs.update('edited', { lastSoloOpponentCount: 0 });
    await waitFor(() => expect(view.getByRole('button').textContent).toBe('0'));
    view.unmount();
    await db.templatePrefs.bulkDelete(['builtin', 'edited']);
    await db.templates.delete('edited');
});

it('defaults to zero, scopes remembered opponents by board and respects manual zero', async () => {
    await db.templatePrefs.put({ templateId: 'solo', lastSoloOpponentCount: 2, updatedAt: 1 });
    const view = render(<Panel id="new" />);
    const select = view.getByRole('button');
    const choose = (n: number) => {
        fireEvent.click(select);
        fireEvent.click(view.getByRole('button', { name: String(n) }));
        expect(select.getAttribute('aria-expanded')).toBe('false');
    };
    expect(select.textContent).toBe('0');
    view.rerender(<Panel id="solo" />);
    await waitFor(() => expect(select.textContent).toBe('2'));
    select.getBoundingClientRect = () => new DOMRect(120, 230, 80, 36);
    fireEvent.click(select);
    const selected = view.getByRole('button', { name: '2' });
    expect(selected.parentElement?.style.bottom).toBe((window.innerHeight - 230 + 8) + 'px');
    expect(document.activeElement).toBe(selected);
    fireEvent.keyDown(selected, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(view.getByRole('button', { name: '3' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(select);
    expect(select.textContent).toBe('2');
    choose(0);
    expect(select.textContent).toBe('0');
    choose(3);
    view.rerender(<Panel id="new" />);
    expect(select.textContent).toBe('0');
    view.rerender(<Panel id="solo" />);
    expect(select.textContent).toBe('3');
    view.unmount();
    await db.templatePrefs.delete('solo');
});

it('keeps touches on the menu and its backdrop inside the quick search flow', () => {
    const view = render(<StrictMode><Panel id="quick" /></StrictMode>);
    const back = vi.spyOn(window.history, 'back');
    const trigger = view.getByRole('button');
    let outsideCount = 0;
    const count = () => { outsideCount++; };
    document.addEventListener('touchstart', count);
    document.addEventListener('mousedown', count);
    try {
        fireEvent.click(trigger);
        expect(back).not.toHaveBeenCalled();
        const option = view.getByRole('button', { name: '19' });
        const backdrop = option.parentElement!.previousElementSibling!;
        for (const el of [option, backdrop]) {
            fireEvent.touchStart(el);
            fireEvent.mouseDown(el);
        }
        fireEvent.click(backdrop);
        expect(outsideCount).toBe(0);
        expect(back).toHaveBeenCalledTimes(1);
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
        expect(trigger.textContent).toBe('0');
    } finally {
        back.mockRestore();
        document.removeEventListener('touchstart', count);
        document.removeEventListener('mousedown', count);
        view.unmount();
    }
});
