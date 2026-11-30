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
 * Repeated active-session renames (A → B → A → C …) with name matching
 * (UX-009, UX-012). Each rename goes through the real hook and confirmation
 * dialog; the board is saved as the template store would save it (a built-in
 * board is forked into a user copy on its first save).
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

const scoreColumn = { id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true } as GameTemplate['columns'][number];
const board = (name: string, extra: Partial<GameTemplate> = {}): GameTemplate => ({
  id: 'board-1', name, columns: [scoreColumn], createdAt: 1, ...extra,
});
const entry = (id: string, name: string, extra: Partial<SavedListItem> = {}): SavedListItem => ({
  id, name, lastUsed: 900, usageCount: 3, ...extra,
});
const record = (id: string, gameName: string, templateId = 'board-1'): HistoryRecord => ({
  id, templateId, gameName, startTime: 1, endTime: 2, updatedAt: 2, players: [], winnerIds: [],
} as unknown as HistoryRecord);

const message = () => screen.queryByTestId('confirmation-message')?.textContent ?? null;
const historyNames = async () => (await db.history.orderBy('id').toArray()).map(r => r.gameName);
const boardName = async (id: string) => (await db.templates.get(id))?.name;

const fork = (next: GameTemplate) => next.id === 'builtin-x'
  ? { ...next, id: 'fork-1', sourceTemplateId: 'builtin-x' } : next;

const setup = (initial: GameTemplate) => {
  let current = initial;
  const { result } = renderHook(() => useTitleRenameCascade(), { wrapper });
  /** Saves the renamed board; resolves once the dialog is shown (or none was needed). */
  const rename = async (newName: string, save: (next: GameTemplate) => GameTemplate = fork) => {
    const previous = current;
    current = save({ ...previous, name: newName });
    await db.templates.put(current);
    act(() => { result.current(previous, newName, Promise.resolve({ template: current })); });
    await settle();
  };
  const answer = async (choice: '是' | '不必' | 'Yes' | 'No need') => {
    fireEvent.click(screen.getByText(choice));
    await settle(150);
    expect(message()).toBeNull();
  };
  return { rename, answer };
};

describe('repeated board renames by name (UX-009, UX-012)', () => {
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

  it('offers all three parts and 「是」 renames exactly what was counted', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.templates.bulkPut([board('A'), board('A', { id: 'board-2' }), board('C', { id: 'board-3' })]);
    await db.builtins.put(board('A', { id: 'builtin-x' }));
    await db.history.bulkPut([
      record('h1', 'A'), record('h2', 'A', 'board-2'), record('h3', 'A', 'builtin-x'),
      record('h4', 'A', 'deleted-simple'), record('h5', 'A', 'board-3'), record('h6', 'Older'),
    ]);
    const { rename, answer } = setup(board('A'));

    await rename('B');
    expect(screen.getByText('計分板已改名為「B」')).toBeInTheDocument();
    expect(message()).toBe('遊戲記錄、1 張同名計分板與 5 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');

    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'B'));
    expect(await boardName('board-1')).toBe('B');
    expect(await boardName('board-2')).toBe('B');
    expect(await boardName('board-3')).toBe('C');
    expect((await db.builtins.get('builtin-x'))?.name).toBe('A');
    expect(await historyNames()).toEqual(['B', 'B', 'B', 'B', 'B', 'Older']);
  });

  it('「不必」 changes nothing but the board itself', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.templates.put(board('A', { id: 'board-2' }));
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'A', 'board-2')]);
    const { rename, answer } = setup(board('A'));

    await rename('B');
    await answer('不必');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'A'));
    expect(await boardName('board-2')).toBe('A');
    expect(await historyNames()).toEqual(['A', 'A']);
  });

  it('only other boards: 「2 張同名計分板」', async () => {
    await db.templates.bulkPut([board('A', { id: 'board-2' }), board('A', { id: 'board-3' })]);
    const { rename, answer } = setup(board('A'));

    await rename('B');
    expect(message()).toBe('2 張同名計分板也要一同改名稱嗎？');
    await answer('是');
    expect(await boardName('board-2')).toBe('B');
    expect(await boardName('board-3')).toBe('B');
  });

  it('A → B → A → C stays consistent', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.bulkPut([record('h1', 'A'), record('h2', 'A', 'board-2')]);
    const { rename, answer } = setup(board('A'));

    await rename('B');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');

    await rename('A');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'A'));
    expect(await historyNames()).toEqual(['A', 'A']);

    await rename('C');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'C'));
    expect(await historyNames()).toEqual(['C', 'C']);
  });

  it('after declining, the old-named entry and records stay behind; renaming back needs no dialog', async () => {
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.put(record('h1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('B');
    await answer('不必');
    // Nothing is named B: no dialog.
    await rename('C');
    expect(message()).toBeNull();
    // Renaming back from C to A: nothing is named C.
    await rename('A');
    expect(message()).toBeNull();
    // Now A → D offers the entry and record named A again.
    await rename('D');
    expect(message()).toBe('遊戲記錄與 1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'D'));
    expect(await historyNames()).toEqual(['D']);
  });

  it('a name owned by another game skips the entry and still offers the rest', async () => {
    await db.savedGames.bulkPut([entry('g1', 'A'), entry('g2', 'other')]);
    await db.templates.put(board('A', { id: 'board-2' }));
    await db.history.put(record('h1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('Other');
    expect(message()).toBe('1 張同名計分板與 1 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'A'));
    expect(await db.savedGames.get('g2')).toEqual(entry('g2', 'other'));
    expect(await boardName('board-2')).toBe('Other');
    expect(await historyNames()).toEqual(['Other']);
  });

  it('nothing to rename (only the entry, owned name) shows no dialog', async () => {
    await db.savedGames.bulkPut([entry('g1', 'A'), entry('g2', 'Other')]);
    const { rename } = setup(board('A'));

    await rename('Other');
    expect(message()).toBeNull();
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'A'));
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
    await db.templates.put(board('A', { id: 'board-2' }));
    await db.history.put(record('h1', 'A'));
    const { rename, answer } = setup(board('A'));

    await rename('B');
    expect(screen.getByText('Board renamed to “B”')).toBeInTheDocument();
    expect(message()).toBe('Also rename the game record, 1 board with the same name and 1 history record?');
    await answer('Yes');

    await db.templates.put(board('B', { id: 'board-3' }));
    await db.history.bulkPut([record('h2', 'B'), record('h3', 'B', 'board-3')]);
    await rename('C');
    expect(message()).toBe('Also rename the game record, 2 boards with the same name and 3 history records?');
    await answer('No need');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'B'));

    // An entry already named D: only the boards and records are offered.
    await db.savedGames.put(entry('g2', 'D'));
    await db.templates.put(board('C', { id: 'board-4' }));
    await db.history.bulkPut([record('h4', 'C'), record('h5', 'C', 'board-4')]);
    await rename('D');
    expect(message()).toBe('Also rename 1 board with the same name and 2 history records?');
    await answer('No need');
  });

  it('a built-in board forks; the built-in keeps its name and its old-named records are renamed', async () => {
    await db.builtins.put(board('A', { id: 'builtin-x' }));
    await db.savedGames.put(entry('g1', 'A'));
    await db.history.bulkPut([record('h1', 'A', 'builtin-x'), record('h2', 'A', 'board-2')]);
    const { rename, answer } = setup(board('A', { id: 'builtin-x' }));

    await rename('B');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect((await db.builtins.get('builtin-x'))?.name).toBe('A');
    expect(await db.templates.get('builtin-x')).toBeUndefined();
    expect(await boardName('fork-1')).toBe('B');
    expect(await historyNames()).toEqual(['B', 'B']);

    await rename('C');
    expect(message()).toBe('遊戲記錄與 2 筆歷史紀錄也要一同改名稱嗎？');
    await answer('是');
    expect(await db.savedGames.get('g1')).toEqual(entry('g1', 'C'));
    expect(await historyNames()).toEqual(['C', 'C']);
  });
});
