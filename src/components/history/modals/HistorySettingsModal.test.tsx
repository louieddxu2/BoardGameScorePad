import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, waitFor } from '@testing-library/react';
import type { HistoryRecord } from '../../../types';
import { ConfirmationProvider } from '../../../hooks/useConfirm';
import { _resetActiveCountForTesting } from '../../../hooks/useModalBackHandler';

vi.mock('../../../services/relationshipService', () => ({
  relationshipService: { processGameEnd: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../../../i18n/history', () => ({
  useHistoryTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../shared/ConfirmationModal', () => ({
  default: ({ title, confirmText, cancelText, onConfirm, onCancel }: any) => (
    <div data-testid="confirm-dialog">
      <h3>{title}</h3>
      <button onClick={onCancel}>{cancelText}</button>
      <button onClick={onConfirm}>{confirmText}</button>
    </div>
  ),
}));

import HistorySettingsModal from './HistorySettingsModal';

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ConfirmationProvider });

// A minimal browser history: pushes add an entry, Back removes one and fires popstate.
let historyDepth = 0;
const modalStack = () => ((window as any).__modalStack || []) as string[];
const pressNativeBack = () => {
  historyDepth -= 1;
  window.dispatchEvent(new PopStateEvent('popstate'));
};

beforeEach(() => {
  _resetActiveCountForTesting();
  historyDepth = 0;
  vi.spyOn(window.history, 'pushState').mockImplementation(() => { historyDepth += 1; });
  vi.spyOn(window.history, 'back').mockImplementation(() => {
    historyDepth -= 1;
    setTimeout(() => window.dispatchEvent(new PopStateEvent('popstate')), 0);
  });
});

afterEach(async () => {
  // Unmount while the fake history is installed and let its close navigation settle,
  // so no delayed stack cleanup or popstate reaches the next test.
  cleanup();
  if (vi.isFakeTimers()) {
    await vi.runAllTimersAsync();
    vi.useRealTimers();
  } else {
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  vi.restoreAllMocks();
  _resetActiveCountForTesting();
});

const START = new Date(2026, 10, 7, 20, 0).getTime();
const END = new Date(2026, 10, 7, 21, 30).getTime();

const makeRecord = (): HistoryRecord => ({
  id: 'record-1',
  templateId: 'template-1',
  gameName: 'Harmonies',
  startTime: START,
  endTime: END,
  players: [
    { id: 'p1', name: 'A', color: '#000', scores: {}, totalScore: 10 },
    { id: 'p2', name: 'B', color: '#fff', scores: {}, totalScore: 7 },
  ],
  winnerIds: ['p1'],
  scoringRule: 'HIGHEST_WINS',
} as unknown as HistoryRecord);

const renderModal = () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <HistorySettingsModal
      isOpen
      onClose={vi.fn()}
      record={makeRecord()}
      onSave={onSave}
      onRestoreTemplate={vi.fn().mockResolvedValue(undefined)}
    />
  );
  const [startInput, endInput] = Array.from(
    view.container.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')
  );
  const save = () => {
    const buttons = view.container.querySelectorAll('button');
    fireEvent.click(buttons[buttons.length - 1]);
  };
  return { onSave, startInput, endInput, save };
};

describe('HistorySettingsModal time fields', () => {
  it('never saves a non-finite time when a time field is cleared', () => {
    const { onSave, startInput, endInput, save } = renderModal();

    // The picker's "clear" action, or deleting one segment on desktop, reports an empty value.
    fireEvent.change(endInput, { target: { value: '' } });
    fireEvent.change(startInput, { target: { value: '' } });
    save();

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0] as HistoryRecord;
    // A NaN endTime is not a valid IndexedDB key: the record would drop out of the
    // endTime index and disappear from the history list.
    expect(saved.endTime).toBe(END);
    expect(saved.startTime).toBe(START);
  });

  it('keeps the partially edited text on screen and applies a completed value', () => {
    const { onSave, endInput, save } = renderModal();

    fireEvent.change(endInput, { target: { value: '' } });
    expect(endInput.value).toBe('');

    fireEvent.change(endInput, { target: { value: '2026-11-07T22:15' } });
    save();

    const saved = onSave.mock.calls[0][0] as HistoryRecord;
    expect(saved.endTime).toBe(new Date(2026, 10, 7, 22, 15).getTime());
  });
});

it('restores an independent template with the saved scoring columns', async () => {
  const record = makeRecord();
  record.snapshotTemplate = {
    id: record.templateId,
    name: 'Original board',
    createdAt: 1,
    sourceTemplateId: 'Built-in-original',
    lastSyncedAt: 2,
    imageId: 'local-image',
    cloudImageId: 'cloud-image',
    columns: [{
      id: 'trees', name: 'Trees', formula: '(a1+next)×c1',
      constants: { c1: 3 }, inputType: 'keypad', isScoring: true,
    }],
  };
  record.bggId = '42';
  const onRestoreTemplate = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const view = render(<HistorySettingsModal
    isOpen record={record} onClose={onClose} onSave={vi.fn()} onRestoreTemplate={onRestoreTemplate}
  />);

  fireEvent.click(view.getByRole('button', { name: 'history_restore_btn' }));

  expect(onRestoreTemplate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: expect.any(String),
    name: 'Harmonies history_restore_suffix',
    columns: record.snapshotTemplate.columns,
    bggId: '42',
    defaultScoringRule: 'HIGHEST_WINS',
    imageId: 'local-image',
    cloudImageId: undefined,
    sourceTemplateId: undefined,
    lastSyncedAt: undefined,
  }));
  expect(onRestoreTemplate.mock.calls[0][0].id).not.toBe(record.templateId);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});

it('keeps the modal open after a failed restore and ignores a second press while restoring', async () => {
  const record = makeRecord();
  record.snapshotTemplate = {
    id: record.templateId, name: 'Original board', createdAt: 1,
    columns: [{ id: 'trees', name: 'Trees', inputType: 'keypad', isScoring: true }],
  } as unknown as HistoryRecord['snapshotTemplate'];
  let rejectRestore: (error: Error) => void = () => {};
  const onRestoreTemplate = vi.fn(() => new Promise<void>((_, reject) => { rejectRestore = reject; }));
  const onClose = vi.fn();
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  const view = render(<HistorySettingsModal
    isOpen record={record} onClose={onClose} onSave={vi.fn()} onRestoreTemplate={onRestoreTemplate}
  />);
  const restoreButton = view.getByRole('button', { name: 'history_restore_btn' });

  fireEvent.click(restoreButton);
  fireEvent.click(restoreButton);
  expect(onRestoreTemplate).toHaveBeenCalledOnce();

  rejectRestore(new Error('db failed'));
  await waitFor(() => expect(restoreButton).not.toBeDisabled());
  expect(onClose).not.toHaveBeenCalled();
  consoleError.mockRestore();
});

it('does not offer the record bookkeeping fields such as updatedAt for editing', () => {
  const record = { ...makeRecord(), updatedAt: 1764660000000 } as HistoryRecord;
  const onSave = vi.fn().mockResolvedValue(undefined);
  const view = render(<HistorySettingsModal
    isOpen record={record} onClose={vi.fn()} onSave={onSave} onRestoreTemplate={vi.fn()}
  />);

  expect(view.queryByText(/updatedAt/)).toBeNull();
  expect(view.queryByText(/Auto-Detected/)).toBeNull();
  expect(view.container.querySelector('input[value="1764660000000"]')).toBeNull();

  fireEvent.click(view.getByRole('button', { name: 'history_save_btn' }));
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'record-1', gameName: 'Harmonies' }));
});

describe('HistorySettingsModal unsaved changes', () => {
  const Harness = ({ onClose, onSave }: { onClose: () => void; onSave: (r: HistoryRecord) => Promise<void> }) => {
    const [isOpen, setIsOpen] = useState(true);
    return <HistorySettingsModal
      isOpen={isOpen}
      record={makeRecord()}
      onClose={() => { onClose(); setIsOpen(false); }}
      onSave={onSave}
      onRestoreTemplate={vi.fn().mockResolvedValue(undefined)}
    />;
  };

  const setup = async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const view = render(<Harness onClose={onClose} onSave={onSave} />);
    // The modal starts listening for Back once the opening navigation has settled.
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(300); }); };
    const note = () => view.container.querySelector('textarea') as HTMLTextAreaElement | null;
    const paths = {
      backdrop: () => fireEvent.click(view.container.querySelector('.modal-backdrop')!),
      closeButton: () => fireEvent.click(view.container.querySelector('h3')!.parentElement!.querySelector('button')!),
      back: () => act(() => { pressNativeBack(); }),
    };
    return { view, onClose, onSave, flush, note, paths };
  };

  it.each(['backdrop', 'closeButton', 'back'] as const)('closes without asking when nothing changed (%s)', async path => {
    const { view, onClose, flush, paths } = await setup();
    expect(historyDepth).toBe(1);

    await paths[path]();
    await flush();

    expect(view.queryByTestId('confirm-dialog')).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
    expect(historyDepth).toBe(0);
    expect(modalStack()).toEqual([]);
  });

  it('does not treat the auto-filled scoring rule and BGG ID defaults as changes', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const record = { ...makeRecord(), scoringRule: undefined, bggId: undefined } as unknown as HistoryRecord;
    const view = render(<HistorySettingsModal
      isOpen record={record} onClose={onClose} onSave={vi.fn()} onRestoreTemplate={vi.fn()}
    />);
    fireEvent.click(view.container.querySelector('.modal-backdrop')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(view.queryByTestId('confirm-dialog')).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(['backdrop', 'closeButton', 'back'] as const)('asks before discarding an edited note (%s); Keep editing keeps it', async path => {
    const { view, onClose, flush, note, paths } = await setup();
    fireEvent.change(note()!, { target: { value: 'line 1\nline 2\nline 3' } });

    await paths[path]();
    await flush();

    expect(view.getByText('history_discard_title')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(historyDepth).toBe(2);
    expect(modalStack()).toEqual(['history-settings', 'global-confirm']);

    fireEvent.click(view.getByRole('button', { name: 'history_discard_cancel' }));
    await flush();

    expect(view.queryByTestId('confirm-dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(note()!.value).toBe('line 1\nline 2\nline 3');
    expect(historyDepth).toBe(1);
    expect(modalStack()).toEqual(['history-settings']);
  });

  it('treats Back on the confirmation as Keep editing, and asks again on the next Back', async () => {
    const { view, onClose, flush, note, paths } = await setup();
    fireEvent.change(note()!, { target: { value: 'kept' } });

    await paths.back();
    await flush();
    await paths.back();
    await flush();

    expect(view.queryByTestId('confirm-dialog')).toBeNull();
    expect(note()!.value).toBe('kept');
    expect(historyDepth).toBe(1);
    expect(modalStack()).toEqual(['history-settings']);

    await paths.back();
    await flush();
    expect(view.getByText('history_discard_title')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['backdrop', 'closeButton', 'back'] as const)('Discard closes without saving (%s)', async path => {
    const { view, onClose, onSave, flush, note, paths } = await setup();
    fireEvent.change(note()!, { target: { value: 'draft' } });

    await paths[path]();
    await flush();
    fireEvent.click(view.getByRole('button', { name: 'history_discard_confirm' }));
    await flush();

    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
    expect(note()).toBeNull();
    expect(historyDepth).toBe(0);
    expect(modalStack()).toEqual([]);
  });

  it('asks for an unfinished time edit', async () => {
    const { view, flush, paths } = await setup();
    const endInput = view.container.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')[1];
    fireEvent.change(endInput, { target: { value: '' } });

    paths.backdrop();
    await flush();

    expect(view.getByText('history_discard_title')).toBeInTheDocument();
  });

  it('saves and closes without asking', async () => {
    const { view, onClose, onSave, flush, note } = await setup();
    fireEvent.change(note()!, { target: { value: 'saved note' } });

    fireEvent.click(view.getByRole('button', { name: 'history_save_btn' }));
    await flush();

    expect(view.queryByTestId('confirm-dialog')).toBeNull();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ note: 'saved note' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(historyDepth).toBe(0);
    expect(modalStack()).toEqual([]);
  });
});
