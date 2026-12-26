import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { db } from '../../../db';
import { useAppData } from '../../../hooks/useAppData';
import { LanguageProvider } from '../../../i18n';
import type { GameTemplate } from '../../../types';
import { useGameLauncher } from './useGameLauncher';

vi.mock('../../../utils/dbMigration', () => ({ migrateFromLocalStorage: async () => {} }));
vi.mock('../../../hooks/useToast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));

it('keeps the full personal board after a name-matched BGG ID and a discarded play', async () => {
  const board: GameTemplate = {
    id: 'my-board', name: 'Orchard', createdAt: 1, updatedAt: 2,
    columns: [{ id: 'fruit', name: 'Fruit', formula: 'a1×c1', constants: { c1: 2 }, inputType: 'keypad', isScoring: true }],
    description: 'My scoring rules', globalVisuals: { aspectRatio: 1.5 },
  };
  await db.templates.put(board);
  await db.bggGames.put({ id: '123', name: board.name, updatedAt: 1 });

  const { result } = renderHook(() => {
    const data = useAppData();
    const { handlePanelStart } = useGameLauncher({
      allVisibleTemplates: data.templates,
      onGetFullTemplate: data.getTemplate,
      onTemplateSave: data.saveTemplate,
      onGameStart: (template, count) => data.startSession(template, count),
    });
    return { data, handlePanelStart };
  }, { wrapper: LanguageProvider });

  act(() => result.current.data.requestGameOptions());
  await waitFor(() => expect(result.current.data.gameOptions).toContainEqual(
    expect.objectContaining({ templateId: board.id, bggId: '123' })
  ));
  const option = result.current.data.gameOptions.find(item => item.templateId === board.id)!;
  await act(async () => { await result.current.handlePanelStart(option, 2, ''); });
  await waitFor(() => expect(result.current.data.currentSession?.bggId).toBe('123'));
  const { currentSession, activeTemplate } = result.current.data;

  await act(async () => { await result.current.data.discardSessionById(currentSession!.id); });

  expect(await db.sessions.get(currentSession!.id)).toBeUndefined();
  const expected = { ...board, bggId: '123', updatedAt: expect.any(Number) };
  expect(await db.templates.get(board.id)).toMatchObject(expected);
  expect(activeTemplate).toMatchObject(expected);
  await waitFor(() => expect(result.current.data.templates.map(t => t.id)).toContain(board.id));
});
