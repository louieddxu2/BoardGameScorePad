import { fireEvent, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { LanguageContext } from '../i18n';
import { useSoloOpponents, VirtualOpponentCount } from './VirtualOpponentCount';

function Panel({ id }: { id: string }) {
    const opponents = useSoloOpponents(id);
    return (
        <LanguageContext.Provider value={{ language: 'zh-TW', setLanguage: () => {} }}>
            <VirtualOpponentCount {...opponents} />
        </LanguageContext.Provider>
    );
}

it('keeps an opponent choice only for the current setup and game', () => {
    const view = render(<Panel id="new" />);
    const select = view.getByRole('button');
    const choose = (n: number) => {
        fireEvent.click(select);
        fireEvent.click(view.getByRole('button', { name: String(n) }));
        expect(select.getAttribute('aria-expanded')).toBe('false');
    };
    expect(select.textContent).toBe('0');
    view.rerender(<Panel id="solo" />);
    choose(2);
    view.rerender(<Panel id="solo" />);
    expect(select.textContent).toBe('2');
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
    expect(select.textContent).toBe('0');
    choose(3);
    view.unmount();
    const reopened = render(<Panel id="solo" />);
    expect(reopened.getByRole('button').textContent).toBe('0');
    reopened.unmount();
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
