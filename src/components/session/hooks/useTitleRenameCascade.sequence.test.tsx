import 'fake-indexeddb/auto';
import React from 'react';
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../../db';
import { ConfirmationProvider } from '../../../hooks/useConfirm';
import { ToastProvider } from '../../../hooks/useToast';
import { _resetActiveCountForTesting } from '../../../hooks/useModalBackHandler';
import { LanguageProvider } from '../../../i18n';
import type { GameTemplate, HistoryRecord, SavedListItem } from '../../../types';
import { useTitleRenameCascade } from './useTitleRenameCascade';

/**
 * UX-009: repeated active-session renames (A → B → A → C …). Each rename goes
 * through the real hook and confirmation dialog; the board is saved as the
 * template store would save it (a built-in board is forked on its first save).
 */
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <LanguageProvider>
    <ToastProvider>
      <ConfirmationProvider>{children}</ConfirmationProvider>
    </ToastProvider>
  </LanguageProvider>
);

const settle = async (ms = 60) => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
};

const board = (name: string, extra: Partial<GameTemplate> = {}): GameTemplate => ({
  id: 'board-1', name, columns: [], createdAt: 1, ...extra,
});
const entry = (id: string, name: string, extra: Partial<SavedListItem> = {}): SavedListItem => ({
  id, name, lastUsed: 900, usageCount: 3, ...extra,
});
const record = (id: string, gameName: string, templateId = 'board-1'): HistoryRecord => ({
  id, templateId, gameName, startTime: 1, endTime: 2, updatedAt: 2, players: [], winnerIds: [],
} as unknown as HistoryRecord);

const message = () => screen.queryByTestId('confirmation-message')?.textContent ?? null;
const historyNames = async () => (await db.history.orderBy('id').toArray()).map(r => r.gameName);

const setup = (initial: GameTemplate) => {
  let current = initial;
  const { result } = renderHook(() => useTitleRenameCascade(), { wrapper });
  /** Renames the board; resolves once the dialog is shown (or none was needed). */
  const rename = async (newName: string, save: (next: GameTemplate) => GameTemplate = next => next) => {
    const previous = current;
    current = save({ ...previous, name: newName });
    act(() => { result.current(previous, newName, Promise.resolve({ template: current })); });
    await settle();
  };
  const answer = async (choice: '是' | '不必') => {
    fireEvent.click(screen.getByText(choice));
    await settle(150);
    expect(message()).toBeNull();
  };
  return { rename, answer };
};

describe('repeated board renames (UX-009)', () => {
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

  it('A → B → A with 「是」 both times', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'A')]);
    const { rename, answer } = setup(board('A'));

    await rename('B');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    expect(screen.getByText('計分板已改名為「B」')).toBeInTheDocument();
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'B', templateId: 'board-1' });
    expect(await historyNames()).toEqual(['B', 'B']);

    await rename('A');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'A', usageCount: 3, lastUsed: 900 });
    expect(await historyNames()).toEqual(['A', 'A']);
  });

  it('A → B with 「不必」, then B → C still offers the linked entry', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.put(record('h1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('B');
    await answer('不必');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'A', templateId: 'board-1' });

    // Nothing in history is named B, so only the entry is offered (as A → C).
    await rename('C');
    expect(message()).toBe('遊戲記錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'C', templateId: 'board-1' });
    expect(await historyNames()).toEqual(['A']);
  });

  it('B → A after declining needs no dialog, keeps the link, and later renames still work', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.put(record('h1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('B');
    await answer('不必');
    await rename('A');
    expect(message()).toBeNull();
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'A', templateId: 'board-1' });

    await rename('C');
    expect(message()).toBe('遊戲記錄與 1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'C' });
    expect(await historyNames()).toEqual(['C']);
  });

  it('B → A offers history saved under B even though this board\'s own entry is named A', async () => {
    await db.savedGames.put(entry('g1', 'A', { templateId: 'board-1' }));
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'B')]);
    const { rename, answer } = setup(board('B'));

    await rename('A');
    expect(message()).toBe('1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'A', templateId: 'board-1' });
    expect(await historyNames()).toEqual(['A', 'A']);
  });

  it('the history count matches what 「是」 changes', async () => {
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'Older'), record('h3', 'Older')]);
    const { rename, answer } = setup(board('A'));

    await rename('B');
    expect(message()).toBe('1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await historyNames()).toEqual(['B', 'Older', 'Older']);

    // Nothing of this board is named C: no dialog.
    await db.history.clear();
    await db.history.put(record('h1', 'Older'));
    await rename('C');
    expect(message()).toBeNull();
  });

  it('a name owned by another game: the entry is only linked, history can still be renamed', async () => {
    await db.savedGames.bulkPut([entry('g1', 'A'), entry('g2', 'other')]);
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'A', 'board-2')]);
    const { rename, answer } = setup(board('A'));

    await rename('Other');
    expect(message()).toBe('1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'A', templateId: 'board-1' });
    expect(await db.savedGames.get('g2')).toEqual(entry('g2', 'other'));
    expect(await historyNames()).toEqual(['Other', 'A']);
  });

  it('a name owned by another game with no history of this board shows no dialog but links', async () => {
    await db.savedGames.bulkPut([entry('g1', 'A'), entry('g2', 'Other')]);
    const { rename } = setup(board('A'));

    await rename('Other');
    expect(message()).toBeNull();
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'A', templateId: 'board-1' });
  });

  it('a case-only rename renames the board\'s own entry', async () => {
    await db.savedGames.put(entry('g1', 'catan'));
    await db.history.put(record('h1', 'catan'));
    const { rename, answer } = setup(board('catan'));

    await rename('Catan');
    expect(message()).toBe('遊戲記錄與 1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'Catan' });
    expect(await historyNames()).toEqual(['Catan']);
  });

  it('a case-only rename after declining still finds the linked entry', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('b');
    await answer('不必');
    await rename('B');
    expect(message()).toBe('遊戲記錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'B' });
  });

  it('a quick second rename waits for the first dialog instead of replacing it', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.put(record('h1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('B');
    await rename('C');
    expect(message()).toBe('遊戲記錄與 1 筆歷史紀錄也要一同改名稱嗎？');
    expect(screen.getByText('計分板已改名為「B」')).toBeInTheDocument();
    fireEvent.click(screen.getByText('是'));
    await settle(150);

    expect(message()).toBe('遊戲記錄與 1 筆歷史紀錄也要一同改名稱嗎？');
    expect(screen.getByText('計分板已改名為「C」')).toBeInTheDocument();
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'C' });
    expect(await historyNames()).toEqual(['C']);
  });

  it('uses the English wording with singular and plural counts', async () => {
    localStorage.setItem('app_language', 'en');
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'B'), record('h3', 'B')]);
    const { rename } = setup(board('A'));

    await rename('B');
    expect(screen.getByText('Board renamed to “B”')).toBeInTheDocument();
    expect(message()).toBe('Also rename the game record and 1 history record?');
    fireEvent.click(screen.getByText('Yes'));
    await settle(150);

    await rename('C');
    expect(message()).toBe('Also rename the game record and 3 history records?');
    fireEvent.click(screen.getByText('No need'));
    await settle(150);
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'B', templateId: 'board-1' });
  });

  it('a forked built-in board keeps renaming the records saved under the built-in ID', async () => {
    await db.builtins.put(board('A', { id: 'builtin-x' }));
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.bulkPut([record('h1', 'A', 'builtin-x'), record('h2', 'A', 'board-2')]);
    const { rename, answer } = setup(board('A', { id: 'builtin-x' }));
    const fork = (next: GameTemplate) => next.id === 'builtin-x'
      ? { ...next, id: 'fork-1', sourceTemplateId: 'builtin-x' } : next;

    await rename('B', fork);
    await answer('是');
    expect(await historyNames()).toEqual(['B', 'A']);

    await rename('C', fork);
    expect(message()).toBe('遊戲記錄與 1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toMatchObject({ name: 'C', templateId: 'fork-1' });
    expect(await historyNames()).toEqual(['C', 'A']);
  });
});
