import 'fake-indexeddb/auto';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../../../db';
import { useAppData } from '../../../hooks/useAppData';
import { LanguageProvider } from '../../../i18n';
import { googleDriveService, setAutoConnectPreference } from '../../../services/googleDrive';
import { getHistoryRecord } from '../../../services/historySnapshots';
import type { GameTemplate } from '../../../types';
import { useGameLauncher } from './useGameLauncher';

vi.mock('../../../utils/dbMigration', () => ({ migrateFromLocalStorage: async () => {} }));
vi.mock('../../../hooks/useToast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/useConfirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));

beforeEach(async () => { await db.open(); });
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  await db.delete();
});

const personalBoard: GameTemplate = {
  id: 'my-board', name: 'Orchard', createdAt: 1, updatedAt: 2,
  columns: [{ id: 'fruit', name: 'Fruit', formula: 'a1×c1', constants: { c1: 2 }, inputType: 'keypad', isScoring: true }],
  description: 'My scoring rules', globalVisuals: { aspectRatio: 1.5 },
};

async function startWithBggMatch(board: GameTemplate) {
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
  await waitFor(() => expect(result.current.data.currentSession).toMatchObject({ templateId: board.id, bggId: '123' }));
  const expected = { ...board, bggId: '123', updatedAt: expect.any(Number) };
  expect(result.current.data.activeTemplate).toMatchObject(expected);
  expect(await db.templates.get(board.id)).toMatchObject(expected);
  return { result, sessionId: result.current.data.currentSession!.id, expected };
}

it('keeps the full personal board after a name-matched BGG ID and a discarded play', async () => {
  const { result, sessionId, expected } = await startWithBggMatch(personalBoard);
  await act(async () => { await result.current.data.discardSessionById(sessionId); });

  expect(result.current.data.currentSession).toBeNull();
  expect(await db.sessions.get(sessionId)).toBeUndefined();
  expect(await db.templates.get(personalBoard.id)).toMatchObject(expected);
  await waitFor(() => expect(result.current.data.templates.map(t => t.id)).toContain(personalBoard.id));
});

it('keeps the board when a saved draft is discarded from the library', async () => {
  const { result, sessionId, expected } = await startWithBggMatch(personalBoard);
  await act(async () => { await result.current.data.exitSession({ location: 'Home' }); });
  expect(result.current.data.currentSession).toBeNull();
  expect(await db.sessions.get(sessionId)).toMatchObject({ templateId: personalBoard.id, status: 'active' });

  await act(async () => { await result.current.data.discardSessionById(sessionId); });

  expect(await db.sessions.get(sessionId)).toBeUndefined();
  expect(await db.templates.get(personalBoard.id)).toMatchObject(expected);
});

it('keeps an expansion-only board when exiting an untouched play with no expansion enabled', async () => {
  const board: GameTemplate = {
    id: 'expansion-board', name: 'Harvest', createdAt: 1, updatedAt: 2,
    columns: [],
    scoreboardModes: {
      options: [{ id: 'orchard', name: 'Orchard', bggIds: ['456'] }],
      columns: [{ requiredModeIds: ['orchard'], column: personalBoard.columns[0] }],
      order: ['fruit'],
    },
  };
  const { result, sessionId, expected } = await startWithBggMatch(board);
  expect(result.current.data.currentSession?.enabledModeIds ?? []).toEqual([]);
  await act(async () => { await result.current.data.exitSession(); });

  expect(result.current.data.currentSession).toBeNull();
  expect(await db.sessions.get(sessionId)).toBeUndefined();
  expect(await db.templates.get(board.id)).toMatchObject(expected);
});

it('keeps scoring rules and layout in both the library and the saved history snapshot', async () => {
  const { result, sessionId, expected } = await startWithBggMatch(personalBoard);
  await act(async () => { await result.current.data.saveToHistory(); });

  expect(await getHistoryRecord(sessionId)).toMatchObject({ bggId: '123', snapshotTemplate: expected });
  expect(await db.templates.get(personalBoard.id)).toMatchObject(expected);
});

it('keeps the full pinned board locally and in the automatic backup', async () => {
  const board = { ...personalBoard, supportedColors: ['#b04030', '#124568'], cloudImageId: 'background' };
  localStorage.setItem('sm_pinned_ids', JSON.stringify([board.id]));
  setAutoConnectPreference(true);
  const backup = vi.spyOn(googleDriveService, 'backupTemplate').mockResolvedValue(null);
  const trash = vi.spyOn(googleDriveService, 'softDeleteFolder').mockResolvedValue(undefined);

  const { result, sessionId, expected } = await startWithBggMatch(board);
  await act(async () => { await result.current.data.discardSessionById(sessionId); });

  expect(backup).toHaveBeenCalledOnce();
  expect(backup.mock.calls[0][0]).toMatchObject(expected);
  expect(trash).not.toHaveBeenCalled();
  expect(await db.templates.get(board.id)).toMatchObject(expected);
});
