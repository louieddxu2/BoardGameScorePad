import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { db } from './db';
import { ConfirmationProvider } from './hooks/useConfirm';
import { ToastProvider } from './hooks/useToast';
import { LanguageProvider } from './i18n';
import type { GameTemplate } from './types';

vi.mock('./utils/dbMigration', () => ({ migrateFromLocalStorage: async () => {} }));

afterEach(async () => {
  cleanup();
  await db.delete();
  localStorage.clear();
});

it('shows the original rows on a BGG match and again when reopening the board after discard', async () => {
  localStorage.setItem('app_language', 'en');
  const board: GameTemplate = {
    id: 'my-orchard', name: 'Orchard', createdAt: 1, updatedAt: 2,
    columns: [
      { id: 'fruit', name: 'Fruit', formula: 'a1×c1', constants: { c1: 2 }, inputType: 'keypad', isScoring: true },
      { id: 'birds', name: 'Birds', formula: 'a1', inputType: 'keypad', isScoring: true },
    ],
  };
  await db.templates.put(board);
  await db.bggGames.put({ id: '123', name: board.name, updatedAt: 1 });
  render(
    <LanguageProvider>
      <ToastProvider><ConfirmationProvider><App /></ConfirmationProvider></ToastProvider>
    </LanguageProvider>
  );

  // Start through the panel, which links the dictionary ID to the existing library card.
  await screen.findByRole('heading', { name: board.name });
  fireEvent.click(screen.getByRole('button', { name: 'Start New' }));
  fireEvent.change(within(screen.getByRole('banner')).getByRole('searchbox'), { target: { value: board.name } });
  fireEvent.click(await screen.findByRole('button', { name: /^Orchard/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Start Scoring' }));

  expect(await screen.findByText('Fruit')).toBeVisible();
  expect(screen.getByText('Birds')).toBeVisible();

  // Scoring opens the explicit discard flow and exercises the custom multiplier.
  const fruitCell = document.querySelector('[data-score-cell="player_1:fruit"]')!.firstElementChild!;
  fireEvent.click(fruitCell);
  const keypad = within(document.querySelector('[data-session-input-panel="true"]')!);
  fireEvent.click(await keypad.findByRole('button', { name: '3' }));
  fireEvent.click(fruitCell);
  const firstTotal = () => document.querySelector('#live-totals-bar .player-col-player_1');
  await waitFor(() => expect(firstTotal()).toHaveTextContent(/^6$/));

  fireEvent.click(document.querySelector('svg.lucide-arrow-left')!.closest('button')!);
  fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
  const dialog = (await screen.findByText('Discard Game?')).closest('.modal-container') as HTMLElement;
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.queryByText('Fruit')).not.toBeInTheDocument());
  expect(await db.templates.get(board.id)).toMatchObject({ bggId: '123', columns: board.columns });

  // Reopen from the library to verify the rows were saved beyond the first session.
  fireEvent.click(await screen.findByRole('heading', { name: board.name }));
  fireEvent.click(await screen.findByRole('button', { name: 'Start Scoring' }));
  expect(await screen.findByText('Fruit')).toBeVisible();
  expect(screen.getByText('Birds')).toBeVisible();
  expect(firstTotal()).toHaveTextContent(/^0$/);
}, 10_000);
