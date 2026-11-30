import 'fake-indexeddb/auto';
import React from 'react';
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../db';
import { ConfirmationProvider } from '../../../hooks/useConfirm';
import { ToastProvider } from '../../../hooks/useToast';
import { _resetActiveCountForTesting } from '../../../hooks/useModalBackHandler';
import { LanguageProvider } from '../../../i18n';
import type { GameSession, GameTemplate, HistoryRecord, SavedListItem } from '../../../types';
import { useGameOptionAggregator } from '../../../features/game-selector/hooks/useGameOptionAggregator';
import { useDashboardData } from '../../dashboard/hooks/useDashboardData';
import { useSessionEvents } from './useSessionEvents';
import { useSessionState } from './useSessionState';

const template: GameTemplate = {
  id: 'board-1',
  name: 'Old Name',
  columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }],
  createdAt: 1,
};

const session: GameSession = {
  id: 'session-1',
  templateId: template.id,
  name: template.name,
  startTime: 1,
  status: 'active',
  players: [{ id: 'p1', name: 'Player 1', color: '#fff', scores: {}, totalScore: 0 }],
};

const savedGame = (id: string, name: string): SavedListItem => ({ id, name, lastUsed: 900, usageCount: 3 });
const record = (id: string, gameName: string, templateId = template.id): HistoryRecord => ({
  id, templateId, gameName, startTime: 1, endTime: 2, updatedAt: 2, players: [], winnerIds: [],
} as unknown as HistoryRecord);

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <LanguageProvider>
    <ToastProvider>
      <ConfirmationProvider>{children}</ConfirmationProvider>
    </ToastProvider>
  </LanguageProvider>
);

const settle = async (ms = 50) => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
};

/** Renders the session event hook and renames the title through its real commit path. */
const renameTitle = async (newName: string) => {
  const onUpdateTemplate = vi.fn(async (next: GameTemplate) => ({ template: next, session: null }));
  const props = {
    session,
    template,
    savedPlayers: [],
    onUpdateSession: () => undefined,
    onUpdateTemplate,
    onUpdateSavedPlayer: () => undefined,
    onExit: () => undefined,
    onResetScores: () => undefined,
  };
  const { result } = renderHook(() => {
    const state = useSessionState(props);
    return { state, events: useSessionEvents(props, state) };
  }, { wrapper });
  act(() => { result.current.state.setUiState(p => ({ ...p, isEditingTitle: true })); });
  await settle();
  // Typing alone never queries or asks; only the commit does.
  expect(screen.queryByTestId('confirmation-message')).toBeNull();
  await act(async () => { await result.current.events.handleTitleSubmit(newName); });
  await settle();
  return onUpdateTemplate;
};

const message = () => screen.queryByTestId('confirmation-message')?.textContent ?? null;

/** The home list as built from the stored boards and game list. */
const homeOptions = (boards: GameTemplate[], games: SavedListItem[]) => renderHook(() => {
  const options = useGameOptionAggregator(boards, games);
  return {
    options,
    dashboard: useDashboardData({
      userTemplates: boards, systemTemplates: [], pinnedIds: [], recentlyPlayedGames: options,
      activeSessionIds: [], activeSessions: [], getSessionPreview: () => null,
    }),
  };
}).result.current;

describe('board title rename cascade (UX-012)', () => {
  beforeEach(async () => {
    _resetActiveCountForTesting();
    localStorage.setItem('app_language', 'zh-TW');
    window.history.replaceState({ page: 'score-sheet' }, '');
    await Promise.all(db.tables.map(table => table.clear()));
  });

  afterEach(async () => {
    cleanup();
    await settle(100);
    _resetActiveCountForTesting();
    localStorage.removeItem('app_language');
  });

  it("renames without a dialog when nothing matches", async () => {
    await db.savedGames.put(savedGame('other', 'Other Game'));
    const onUpdateTemplate = await renameTitle('New Name');

    expect(onUpdateTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'New Name' }));
    expect(message()).toBeNull();
    expect(await db.savedGames.get('other')).toEqual(savedGame('other', 'Other Game'));
  });

  it("does not query when the name did not change", async () => {
    const where = vi.spyOn(db.savedGames, 'where');
    await renameTitle('Old Name');
    expect(where).not.toHaveBeenCalled();
    where.mockRestore();
  });

  it('「是」 renames the entry and every record named the old name; the home item opens the board', async () => {
    await db.savedGames.put(savedGame('g1', 'Old Name'));
    await db.history.bulkPut([record('h1', 'Old Name'), record('h2', 'Old Name', 'builtin-x')]);
    await renameTitle('New Name');

    expect(screen.getByText('計分板已改名為「New Name」')).toBeInTheDocument();
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    fireEvent.click(screen.getByText('是'));
    await settle(150);

    const stored = await db.savedGames.get('g1');
    expect(stored).toEqual(savedGame('g1', 'New Name'));
    expect((await db.history.orderBy('id').toArray()).map(r => r.gameName)).toEqual(['New Name', 'New Name']);

    const renamed = { ...template, name: 'New Name' };
    const home = homeOptions([renamed], [stored!]);
    expect(home.options.filter(option => option.displayName === 'New Name')).toEqual([
      expect.objectContaining({ savedGameId: 'g1', templateId: 'board-1' }),
    ]);
  });

  it("「不必」 changes nothing else; the old-named entry is its own game", async () => {
    await db.savedGames.put(savedGame('g1', 'Old Name'));
    await db.history.put(record('h1', 'Old Name'));
    await renameTitle('New Name');

    fireEvent.click(screen.getByText('不必'));
    await settle(150);

    const stored = await db.savedGames.get('g1');
    expect(stored).toEqual(savedGame('g1', 'Old Name'));
    expect((await db.history.get('h1'))?.gameName).toBe('Old Name');

    // Finishing the next game records it under the board's name as a new entry.
    const next = { ...savedGame('g2', 'New Name'), lastUsed: 1000, usageCount: 1 };
    const renamed = { ...template, name: 'New Name' };
    const home = homeOptions([renamed], [stored!, next]);
    const named = home.options.filter(option => option.displayName === 'New Name');
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ savedGameId: 'g2', templateId: 'board-1' });
    // The old-named entry is a separate game without a board (accepted by the owner).
    expect(home.options.find(option => option.savedGameId === 'g1')).toMatchObject({
      displayName: 'Old Name', templateId: undefined,
    });
    const recentNew = home.dashboard.recentTemplates.filter(item => item.template.name === 'New Name');
    expect(recentNew).toHaveLength(1);
    expect(recentNew[0]).toMatchObject({ template: { id: 'board-1' }, needsResolution: false });
  });

  it("never renames the entry to a name used by another game; history is still offered", async () => {
    await db.savedGames.bulkPut([savedGame('g1', 'Old Name'), savedGame('g2', 'New Name')]);
    await db.history.put(record('h1', 'Old Name'));
    await renameTitle('New Name');

    expect(message()).toBe('1 筆歷史紀錄也要一同改名稱嗎？');
    fireEvent.click(screen.getByText('是'));
    await settle(150);
    expect(await db.savedGames.get('g1')).toEqual(savedGame('g1', 'Old Name'));
    expect(await db.savedGames.get('g2')).toEqual(savedGame('g2', 'New Name'));
    expect((await db.history.get('h1'))?.gameName).toBe('New Name');
  });
});
