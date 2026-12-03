import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n';
import { ToastProvider } from '../../hooks/useToast';
import { _resetActiveCountForTesting } from '../../hooks/useModalBackHandler';
import { HistoryRecord } from '../../types';
import HistoryReviewView from './HistoryReviewView';

vi.mock('../../hooks/useAppData', () => ({
  useAppData: () => ({ savedLocations: [], updateSavedLocation: vi.fn(), saveTemplate: vi.fn() }),
}));
vi.mock('../../hooks/useGoogleDrive', () => ({
  useGoogleDrive: () => ({ downloadCloudImage: vi.fn(), isAutoConnectEnabled: false, isConnected: false }),
}));
vi.mock('../../hooks/usePhotoManager', () => ({
  usePhotoManager: () => ({
    photoInputRef: React.createRef<HTMLInputElement>(),
    galleryInputRef: React.createRef<HTMLInputElement>(),
    isCameraOpen: false,
    openCamera: vi.fn(),
  }),
}));
vi.mock('../session/parts/ScoreGrid', () => ({
  default: ({ scrollContainerRef, onToggleToolbox }: {
    scrollContainerRef: React.RefObject<HTMLDivElement>;
    onToggleToolbox: () => void;
  }) => (
    <div ref={scrollContainerRef} data-testid="history-score-grid">
      <button onClick={onToggleToolbox}>Toggle toolbox</button>
    </div>
  ),
}));
vi.mock('../session/parts/TotalsBar', () => ({ default: () => null }));
vi.mock('../session/modals/ScreenshotModal', async () => {
  const { useModalBackHandler } = await import('../../hooks/useModalBackHandler');
  return {
    default: ({ isOpen, onClose, layout }: { isOpen: boolean; onClose: () => void; layout?: unknown }) => {
      useModalBackHandler(isOpen, onClose, 'screenshot');
      return isOpen ? <div>Screenshot preview<pre data-testid="screenshot-layout">{JSON.stringify(layout)}</pre></div> : null;
    },
  };
});
vi.mock('../session/modals/PhotoGalleryModal', () => ({
  default: ({ overlayData }: { overlayData?: { columns?: Array<{ id: string; showInPhoto?: boolean }> } }) => (
    <div data-testid="photo-columns">{JSON.stringify(overlayData?.columns ?? [])}</div>
  ),
}));
vi.mock('./modals/HistorySettingsModal', () => ({ default: () => null }));
vi.mock('./HistoryPhotoStrip', () => ({ default: () => null }));

const makeRecord = (columnCount = 6): HistoryRecord & Required<Pick<HistoryRecord, 'snapshotTemplate'>> => ({
  id: 'history-toolbox-test',
  templateId: 'toolbox-template',
  gameName: 'Toolbox test',
  startTime: 1,
  endTime: 2,
  players: [],
  winnerIds: [],
  snapshotTemplate: {
    id: 'toolbox-template',
    name: 'Toolbox test',
    createdAt: 1,
    columns: Array.from({ length: columnCount }, (_, index) => ({
      id: `column-${index}`, name: `Column ${index}`, formula: 'a1', inputType: 'keypad', isScoring: true,
    })),
  },
});

describe('HistoryReviewView toolbox browser history', () => {
  let entries: unknown[];
  let historyIndex: number;

  beforeEach(() => {
    vi.useFakeTimers();
    _resetActiveCountForTesting();
    localStorage.setItem('app_language', 'en');
    entries = [{ page: 'history-list' }];
    historyIndex = 0;
    vi.spyOn(window.history, 'pushState').mockImplementation(state => {
      entries.splice(historyIndex + 1);
      entries.push(state);
      historyIndex += 1;
    });
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.setTimeout(() => {
        historyIndex = Math.max(0, historyIndex - 1);
        window.dispatchEvent(new PopStateEvent('popstate', { state: entries[historyIndex] }));
      }, 0);
    });
  });

  afterEach(() => {
    cleanup();
    vi.runAllTimers();
    _resetActiveCountForTesting();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const renderReview = (record = makeRecord()) => {
    const onExit = vi.fn();
    render(
      <LanguageProvider><ToastProvider>
        <HistoryReviewView record={record} onExit={onExit} zoomLevel={1} />
      </ToastProvider></LanguageProvider>,
    );
    act(() => { vi.advanceTimersByTime(300); });
    const scroller = screen.getByTestId('history-score-grid');
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, value: 300 },
      scrollHeight: { configurable: true, value: 1000 },
      scrollTop: { configurable: true, writable: true, value: 700 },
    });
    return { onExit, scroller };
  };

  const toolbox = () => document.querySelector('[data-history-toolbox="true"]');
  const toggleToolbox = () => fireEvent.click(screen.getByRole('button', { name: 'Toggle toolbox' }));
  const openToolbox = (source: 'button' | 'swipe', scroller: HTMLElement) => {
    if (source === 'button') toggleToolbox();
    else {
      fireEvent.touchStart(scroller, { touches: [{ clientX: 120, clientY: 200 }] });
      fireEvent.touchMove(scroller, { touches: [{ clientX: 120, clientY: 130 }] });
      fireEvent.touchEnd(scroller, { changedTouches: [{ clientX: 120, clientY: 130 }], touches: [] });
    }
  };
  const browserBack = () => {
    act(() => {
      historyIndex -= 1;
      window.dispatchEvent(new PopStateEvent('popstate', { state: entries[historyIndex] }));
    });
  };

  it('passes the historical template columns to photo sharing', () => {
    const record = makeRecord(1);
    record.snapshotTemplate.columns[0].showInPhoto = true;
    renderReview(record);
    expect(JSON.parse(screen.getByTestId('photo-columns').textContent || '[]'))
      .toMatchObject([{ id: 'column-0', showInPhoto: true }]);
  });

  it.each(['button', 'swipe'] as const)('adds one toolbox entry for %s and handles immediate Back without exiting the review', source => {
    const { onExit, scroller } = renderReview();
    openToolbox(source, scroller);

    expect(toolbox()).toHaveClass('translate-y-0');
    expect(entries).toEqual([
      { page: 'history-list' }, { modal: 'history-root' }, { modal: 'history-toolbox' },
    ]);

    browserBack();

    expect(toolbox()).toHaveClass('translate-y-full');
    expect(onExit).not.toHaveBeenCalled();
    expect(window.history.back).not.toHaveBeenCalled();
    expect((window as any).__modalStack).toEqual(['history-root']);
    expect(historyIndex).toBe(1);
  });

  it.each(['button', 'top-scroll'] as const)('consumes only the toolbox entry when closed by %s', async source => {
    const { onExit, scroller } = renderReview();
    openToolbox('swipe', scroller);
    if (source === 'button') toggleToolbox();
    else {
      scroller.scrollTop = 0;
      fireEvent.scroll(scroller);
    }

    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(toolbox()).toHaveClass('translate-y-full');
    expect(window.history.back).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();
    expect(historyIndex).toBe(1);
    expect((window as any).__modalStack).toEqual(['history-root']);
  });

  it('preserves the reopened toolbox after its previous asynchronous close', async () => {
    renderReview();
    toggleToolbox();
    toggleToolbox();
    toggleToolbox();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersToNextTimerAsync();
    });

    expect(toolbox()).toHaveClass('translate-y-0');
    expect(entries).toEqual([
      { page: 'history-list' }, { modal: 'history-root' }, { modal: 'history-toolbox' },
    ]);
    expect(historyIndex).toBe(2);
    expect(window.history.back).toHaveBeenCalledTimes(1);
  });

  it('closes screenshot preview before the toolbox without consuming the review root', async () => {
    const { onExit } = renderReview();
    toggleToolbox();
    fireEvent.click(screen.getByRole('button', { name: 'Screenshot' }));
    act(() => { vi.advanceTimersByTime(300); });

    expect(entries[entries.length - 1]).toEqual({ modal: 'screenshot' });
    browserBack();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    expect(screen.queryByText('Screenshot preview')).not.toBeInTheDocument();
    expect(toolbox()).toHaveClass('translate-y-0');
    expect(historyIndex).toBe(2);

    browserBack();

    expect(toolbox()).toHaveClass('translate-y-full');
    expect(onExit).not.toHaveBeenCalled();
    expect(historyIndex).toBe(1);
    expect(window.history.back).not.toHaveBeenCalled();
  });

  it('measures the on-screen grid before opening the toolbox screenshot', () => {
    renderReview(makeRecord(1));
    const sized = (el: HTMLElement, width: number, height: number) => {
      Object.defineProperties(el, {
        offsetWidth: { configurable: true, value: width },
        offsetHeight: { configurable: true, value: height },
      });
      return el;
    };
    const headerRow = sized(document.createElement('div'), 400, 48);
    headerRow.id = 'live-player-header-row';
    headerRow.appendChild(sized(document.createElement('div'), 132, 48));
    const playerHeader = sized(document.createElement('div'), 96, 48);
    playerHeader.setAttribute('data-player-header-id', 'seat-1');
    headerRow.appendChild(playerHeader);
    const row = sized(document.createElement('div'), 400, 64);
    row.id = 'row-column-0';
    document.body.append(headerRow, row);

    fireEvent.click(screen.getByRole('button', { name: 'Screenshot' }));

    expect(JSON.parse(screen.getByTestId('screenshot-layout').textContent || 'null')).toEqual({
      itemWidth: 132, playerWidths: { 'seat-1': 96 }, playerHeaderHeight: 48, rowHeights: { 'column-0': 64 },
    });
    headerRow.remove();
    row.remove();
  });

  it('keeps the short-board default toolbox out of browser history', () => {
    const { onExit } = renderReview(makeRecord(2));

    expect(toolbox()).toHaveClass('translate-y-0');
    expect(entries).toEqual([{ page: 'history-list' }, { modal: 'history-root' }]);

    browserBack();

    expect(onExit).toHaveBeenCalledTimes(1);
    expect(historyIndex).toBe(0);
  });

  it('blurs the toolbox memo when browser Back closes the drawer', () => {
    renderReview();
    toggleToolbox();
    const memo = screen.getByRole('textbox');
    act(() => memo.focus());
    expect(memo).toHaveFocus();

    browserBack();

    expect(memo).not.toHaveFocus();
    expect(toolbox()).toHaveClass('translate-y-full');
  });

  it('opens Display from the first toolbox row and mirrors the recorded result and labels', () => {
    const record = makeRecord();
    record.snapshotTemplate.columns[0] = {
      ...record.snapshotTemplate.columns[0],
      name: 'Role',
      inputType: 'clicker',
      showInPhoto: true,
      renderMode: 'label_only',
      quickActions: [{ id: 'navigator', label: 'Navigator', value: 0 }],
    };
    record.players = [
      { id: 'seat-1', name: 'Ada', color: '', totalScore: 10, scores: {} },
      { id: 'seat-2', linkedPlayerId: 'saved-bea', name: 'Bea', color: '', totalScore: 7,
        scores: { 'column-0': { parts: [0], optionId: 'navigator' } } },
    ];
    record.winnerIds = ['saved-bea'];
    const { onExit } = renderReview(record);
    toggleToolbox();

    const display = screen.getByRole('button', { name: 'Display' });
    const row = display.parentElement!;
    expect(row.parentElement).toBe(row.closest('[data-toolbox-scroller]')?.firstElementChild?.firstElementChild);
    expect(within(row).getAllByRole('button').map(button => button.textContent)).toEqual([
      'Screenshot', 'Camera', 'Display',
    ]);
    fireEvent.click(display);

    const dialog = screen.getByRole('dialog', { name: 'Score display' });
    expect(dialog).toHaveAttribute('data-allow-landscape', 'true');
    const sides = within(dialog).getAllByRole('list', { hidden: true });
    expect(sides).toHaveLength(2);
    for (const list of sides) {
      const [first, second] = Array.from(list.children);
      expect(first).toHaveAttribute('data-first-place', 'true');
      expect(first).toHaveTextContent('Place 1Bea7Navigator');
      expect(second).toHaveTextContent('Place 2Ada10');
    }
    expect(within(dialog).queryByText('Role')).not.toBeInTheDocument();
    expect(historyIndex).toBe(3);

    browserBack();

    expect(screen.queryByRole('dialog', { name: 'Score display' })).not.toBeInTheDocument();
    expect(toolbox()).toHaveClass('translate-y-0');
    expect(historyIndex).toBe(2);
    expect(onExit).not.toHaveBeenCalled();
  });

  it('uses the recorded cooperative result in the short-board toolbox', () => {
    const record = makeRecord(1);
    record.scoringRule = 'COOP';
    record.players = [{ id: 'seat-1', name: 'Ada', color: '', totalScore: 12, scores: {} }];
    renderReview(record);
    fireEvent.click(screen.getByRole('button', { name: 'Display' }));

    const dialog = screen.getByRole('dialog', { name: 'Score display' });
    expect(within(dialog).getAllByText('Team defeat')).toHaveLength(2);
    expect(historyIndex).toBe(2);
    browserBack();
    expect(toolbox()).toHaveClass('translate-y-0');
    expect(historyIndex).toBe(1);
  });
});
