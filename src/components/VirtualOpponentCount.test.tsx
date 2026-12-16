import 'fake-indexeddb/auto';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LanguageContext } from '../i18n';
import { db } from '../db';
import { useSoloOpponents, VirtualOpponentCount } from './VirtualOpponentCount';

function Panel({ id }: { id: string }) {
    const opponents = useSoloOpponents(id, 19);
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
