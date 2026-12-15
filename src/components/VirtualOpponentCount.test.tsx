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

it('defaults to zero, scopes remembered opponents by board and respects manual zero', async () => {
    await db.templatePrefs.put({ templateId: 'solo', lastSoloOpponentCount: 2, updatedAt: 1 });
    const view = render(<Panel id="new" />);
    const select = view.getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe('0');
    view.rerender(<Panel id="solo" />);
    await waitFor(() => expect(select.value).toBe('2'));
    fireEvent.change(select, { target: { value: '0' } });
    expect(select.value).toBe('0');
    fireEvent.change(select, { target: { value: '3' } });
    view.rerender(<Panel id="new" />);
    expect(select.value).toBe('0');
    view.rerender(<Panel id="solo" />);
    expect(select.value).toBe('3');
    view.unmount();
    await db.templatePrefs.delete('solo');
});
