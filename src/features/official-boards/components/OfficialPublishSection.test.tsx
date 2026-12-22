import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../db';
import type { GameTemplate } from '../../../types';
import { fetchPublishTarget } from '../officialApi';
import OfficialPublishSection from './OfficialPublishSection';

vi.mock('../../../i18n/officialBoards', () => ({ useOfficialBoardsTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../i18n/app', () => ({ useAppTranslation: () => ({ t: () => 'zh-TW' }) }));
vi.mock('../officialApi', async (original) => ({
  ...(await original<typeof import('../officialApi')>()),
  fetchPublishTarget: vi.fn(),
}));

const board = {
  id: 'my-board', name: '羊駝山谷', bggId: '330038', createdAt: 1,
  columns: [{ id: 'a', name: '羊駝' }],
} as GameTemplate;

const openWith = async (target: object, catalogName?: string, dictionaryName?: string) => {
  vi.mocked(fetchPublishTarget).mockResolvedValue({ exists: false, nextVersion: 1, ...target } as never);
  vi.spyOn(db.gameCatalog, 'get').mockResolvedValue(
    (catalogName ? { bggId: '330038', name: catalogName, boards: [], boardIds: [], ruleGameIds: [] } : undefined) as never);
  vi.spyOn(db.bggGames, 'get').mockResolvedValue((dictionaryName ? { id: '330038', name: dictionaryName } : undefined) as never);
  render(<OfficialPublishSection template={board} onGetFullTemplate={vi.fn(async () => board)} />);
  fireEvent.click(screen.getByText('official_publish_title'));
  return (await screen.findByLabelText('official_publish_en_name') as HTMLInputElement).value;
};

describe('official publish English name', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('comes from the synced game catalog when the BGG dictionary lacks the game', async () => {
    expect(await openWith({}, 'Llamaland')).toBe('Llamaland');
  });

  it('keeps the name already published', async () => {
    expect(await openWith({ enName: 'Published Name' }, 'Llamaland')).toBe('Published Name');
  });

  it('falls back to the BGG dictionary when the catalog lacks the game', async () => {
    expect(await openWith({}, undefined, 'Dictionary Name')).toBe('Dictionary Name');
  });
});
