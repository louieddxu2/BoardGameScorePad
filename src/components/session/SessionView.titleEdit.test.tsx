import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SessionView from './SessionView';
import { ConfirmationProvider } from '../../hooks/useConfirm';
import { ToastProvider } from '../../hooks/useToast';
import { LanguageProvider } from '../../i18n';
import { GameSession, GameTemplate } from '../../types';
import { _resetActiveCountForTesting } from '../../hooks/useModalBackHandler';

const mediaHook = vi.hoisted(() => ({
  options: null as { session: GameSession; onUpdateSession: (session: GameSession) => Promise<void> } | null,
}));

vi.mock('../../features/ai-generator/hooks/useAiGenerator', () => ({
  useAiGenerator: () => ({
    status: 'idle',
    reset: vi.fn(),
  }),
}));

vi.mock('../../features/ai-generator/hooks/useAiSimpleGenerator', () => ({
  useAiSimpleGenerator: () => ({
    simpleStatus: 'idle',
    flashStatus: 'idle',
    gemmaStatus: 'idle',
    resetSimple: vi.fn(),
  }),
}));

vi.mock('./hooks/useSessionMedia', async () => {
  const React = await import('react');
  return {
    useSessionMedia: (options: NonNullable<typeof mediaHook.options>) => {
      mediaHook.options = options;
      return {
      fileInputRef: React.createRef<HTMLInputElement>(),
      photoInputRef: React.createRef<HTMLInputElement>(),
      galleryInputRef: React.createRef<HTMLInputElement>(),
      isCameraOpen: false,
      isConnected: false,
      handlePhotoSelect: vi.fn(),
      handleCameraBatchCapture: vi.fn(),
      closeCamera: vi.fn(),
      openPhotoLibrary: vi.fn(),
      openCamera: vi.fn(),
      openScoreCamera: vi.fn(),
      openScannerCamera: vi.fn(),
      openBackgroundUpload: vi.fn(),
      handleCloudDownload: vi.fn(),
      handleFileUpload: vi.fn(),
      handleScannerConfirm: vi.fn(),
      handleDeletePhoto: vi.fn(),
      handleRemoveBackground: vi.fn(),
      };
    },
  };
});

vi.mock('../history/HistoryPhotoStrip', () => ({
  default: ({ photoIds, onPhotoClick }: { photoIds: string[]; onPhotoClick: (id: string) => void }) => (
    <button type="button" aria-label="session-photo-strip" onClick={() => onPhotoClick(photoIds[0])}>
      {photoIds.join(',')}
    </button>
  ),
}));

vi.mock('./modals/PhotoGalleryModal', () => ({
  default: ({ isOpen, initialPhotoId, entryMode }: { isOpen: boolean; initialPhotoId?: string | null; entryMode?: string }) => (
    isOpen ? <div data-testid="photo-gallery-entry">{initialPhotoId}:{entryMode}</div> : null
  ),
}));

const makeTemplate = (): GameTemplate => ({
  id: 'template-1',
  name: 'Scroll Test',
  description: '',
  columns: Array.from({ length: 6 }, (_, index) => ({
    id: `col-${index + 1}`,
    name: `Column ${index + 1}`,
    formula: 'a1',
    inputType: 'keypad',
    isScoring: true,
    rounding: 'none',
  })),
  createdAt: 1,
  updatedAt: 1,
  defaultScoringRule: 'HIGHEST_WINS',
});

const makeSession = (): GameSession => ({
  id: 'session-1',
  templateId: 'template-1',
  name: 'Scroll Test',
  startTime: 1,
  status: 'active',
  scoringRule: 'HIGHEST_WINS',
  winnerIds: [],
  players: [
    { id: 'p1', name: 'Player 1', color: '#ef4444', scores: {}, totalScore: 0 },
    { id: 'p2', name: 'Player 2', color: '#3b82f6', scores: {}, totalScore: 0 },
  ],
});

const renderSession = (overrides: Partial<React.ComponentProps<typeof SessionView>> = {}) => {
  const template = makeTemplate();
  const session = makeSession();

  return render(
    <LanguageProvider>
      <ToastProvider>
        <ConfirmationProvider>
          <SessionView
            session={session}
            template={template}
            savedPlayers={[]}
            savedLocations={[]}
            zoomLevel={1}
            baseImage={null}
            onUpdateSession={vi.fn()}
            onUpdateTemplate={vi.fn()}
            onUpdateSavedPlayer={vi.fn()}
            onUpdateImage={vi.fn()}
            onExit={vi.fn()}
            onResetScores={vi.fn()}
            onSaveToHistory={vi.fn()}
            onDiscard={vi.fn()}
            {...overrides}
          />
        </ConfirmationProvider>
      </ToastProvider>
    </LanguageProvider>
  );
};

// act() defers React work to its end; a second pass runs the timers that work schedules.
const settle = async (ms = 400) => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
};
const modalStack = () => (window as any).__modalStack || [];
const titleInput = () => document.querySelector('input[type="text"]') as HTMLInputElement | null;

const startRename = async (value: string) => {
  fireEvent.click(screen.getByText('Scroll Test'));
  await settle();
  const input = titleInput();
  if (!input) throw new Error('title input not found');
  fireEvent.change(input, { target: { value } });
  return input;
};

// Uses JSDOM's real, asynchronous History API so stale entries would show up.
describe('SessionView title editing history (UX-006)', () => {
  beforeEach(() => {
    _resetActiveCountForTesting();
    localStorage.setItem('app_edit_mode', 'true');
    window.history.replaceState({ page: 'score-sheet' }, '');
  });

  afterEach(async () => {
    cleanup();
    await settle(150);
    _resetActiveCountForTesting();
    localStorage.removeItem('app_edit_mode');
  });

  it('commits the typed title before a header button runs its action', async () => {
    const onUpdateTemplate = vi.fn();
    renderSession({ onUpdateTemplate });
    await settle();

    const input = await startRename('Renamed Board');
    const lock = screen.getByTitle('Lock Edit (Switch to Play Mode)');
    // The header keeps focus on inputs, so pressing it must not rely on blur.
    expect(fireEvent.mouseDown(lock)).toBe(false);
    fireEvent.click(lock);
    expect(input.isConnected).toBe(false);
    expect(onUpdateTemplate).toHaveBeenCalledTimes(1);
    expect(onUpdateTemplate.mock.calls[0][0].name).toBe('Renamed Board');
    await settle();

    expect(screen.getByTitle('Unlock Edit (Switch to Edit Mode)')).toBeInTheDocument();
    expect(window.history.state).toEqual({ page: 'score-sheet' });
    expect(modalStack()).toEqual([]);
  });

  it('applies an expansion to this play whether or not the board is locked', async () => {
    const template = makeTemplate();
    template.scoreboardModes = {
      options: [{ id: 'a', name: 'Expansion A' }],
      columns: [{
        requiredModeIds: ['a'],
        column: { ...template.columns[0], id: 'extra', name: 'Extra points' },
      }],
    };
    const onUpdateSession = vi.fn();
    renderSession({ template, onUpdateSession });
    // "All" shows the whole table without changing this play.
    expect(document.getElementById('row-extra')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'All' })); });
    expect(document.getElementById('row-extra')).toBeInTheDocument();
    expect(onUpdateSession).not.toHaveBeenCalled();
    // Unlocked (editing): the selection is this play's own, not a preview.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Expansion A' })); });
    expect(onUpdateSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ enabledModeIds: ['a'] }));
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('starts a fresh choice when a module is tapped from the whole-table view', async () => {
    const template = makeTemplate();
    template.scoreboardModes = {
      options: [{ id: 'a', name: 'Module A' }, { id: 'b', name: 'Module B' }],
      columns: ['a', 'b'].map(id => ({
        requiredModeIds: [id],
        column: { ...template.columns[0], id: `extra-${id}`, name: `Extra ${id}` },
      })),
    };
    const onUpdateSession = vi.fn();
    renderSession({ template, session: { ...makeSession(), enabledModeIds: ['a'] }, onUpdateSession });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'All' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Module B' })); });
    expect(onUpdateSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ enabledModeIds: ['b'] }));
  });

  it('copies an item straight into the board, remembering its source for a later expansion rename', async () => {
    const template = makeTemplate();
    template.scoreboardModes = { options: [{ id: 'a', name: 'Expansion A' }], columns: [] };
    const onUpdateTemplate = vi.fn(async (next: GameTemplate) => ({ template: next }));
    renderSession({ template, onUpdateTemplate: onUpdateTemplate as never });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy existing:' })); });
    await act(async () => { fireEvent.click(screen.getByText('Column 2')); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy 1 selected' })); });
    const saved = onUpdateTemplate.mock.calls[onUpdateTemplate.mock.calls.length - 1][0];
    expect(saved.columns[saved.columns.length - 1]).toMatchObject({
      name: 'Column 2 (Copy)', copySource: { name: 'Column 2', generatedName: 'Column 2 (Copy)' },
    });
    expect(screen.queryByText('Save Changes')).toBeNull();
  });

  it('applies a conflicting expansion selection with the item switched to direct point entry', async () => {
    const template = makeTemplate();
    const base = template.columns[0];
    const variant = (id: string, requiredModeIds: string[], factor: number) => ({
      requiredModeIds, column: { ...base, id, formula: 'a1×c1', constants: { c1: factor } },
    });
    template.scoreboardModes = {
      options: [{ id: 'a', name: 'Expansion A' }, { id: 'b', name: 'Expansion B' }],
      // No rule says how Column 1 scores when both are active.
      columns: [variant('v-a', ['a'], 2), variant('v-b', ['b'], 3)],
    };
    const session = { ...makeSession(), enabledModeIds: ['a'] };
    const onUpdateSession = vi.fn();
    localStorage.setItem('app_edit_mode', 'false');
    const view = renderSession({ template, session, onUpdateSession });

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Expansion B' })); });
    expect(onUpdateSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ enabledModeIds: ['a', 'b'] }));
    expect(await screen.findByText('No single rule decides “Column 1” in this combination, so enter its points directly.')).toBeInTheDocument();

    view.unmount();
    renderSession({ template, session: { ...session, enabledModeIds: ['a', 'b'] } });
    expect(document.getElementById('row-col-1~direct')).toBeInTheDocument();
    expect(screen.getByTitle('Conflicting rules · enter points directly')).toHaveTextContent('Enter points');
  });

  it('opens a header menu only after the title history entry is gone', async () => {
    const onUpdateTemplate = vi.fn();
    renderSession({ onUpdateTemplate });
    await settle();

    await startRename('Shared Board');
    const share = document.querySelector('svg.lucide-share2, svg.lucide-share-2')?.closest('button');
    if (!share) throw new Error('share button not found');
    fireEvent.mouseDown(share);
    fireEvent.click(share);
    await settle();

    expect(onUpdateTemplate.mock.calls.map(([template]) => template.name)).toEqual(['Shared Board']);
    expect(titleInput()).toBeNull();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(modalStack()).toEqual(['session-share-menu']);
    expect(window.history.state).toEqual({ modal: 'session-share-menu' });

    await settle(); // Share menu's own back-listener guard.
    act(() => window.history.back());
    await settle();
    expect(screen.queryByText('Preview')).toBeNull();
    expect(modalStack()).toEqual([]);
    expect(window.history.state).toEqual({ page: 'score-sheet' });
  });

  it('closes a second rename with one Back and keeps the typed name', async () => {
    const onUpdateTemplate = vi.fn();
    renderSession({ onUpdateTemplate });
    await settle();

    const first = await startRename('First Name');
    fireEvent.blur(first);
    fireEvent.click(document.body);
    await settle();
    expect(titleInput()).toBeNull();
    expect(window.history.state).toEqual({ page: 'score-sheet' });

    await startRename('Second Name');
    act(() => window.history.back());
    await settle();

    expect(titleInput()).toBeNull();
    expect(onUpdateTemplate.mock.calls.map(([template]) => template.name)).toEqual(['First Name', 'Second Name']);
    expect(window.history.state).toEqual({ page: 'score-sheet' });
    expect(modalStack()).toEqual([]);
  });

  it('keeps the current name when Back ends a rename with an empty title', async () => {
    const onUpdateTemplate = vi.fn();
    renderSession({ onUpdateTemplate });
    await settle();

    await startRename('   ');
    act(() => window.history.back());
    await settle();

    expect(titleInput()).toBeNull();
    expect(onUpdateTemplate).not.toHaveBeenCalled();
    expect(modalStack()).toEqual([]);
  });
});

const scoreCell = () => {
  const cell = document.querySelector('#row-col-1 .player-col-p1 > div') as HTMLElement | null;
  if (!cell) throw new Error('score cell not found');
  return cell;
};
const playerHeader = () => document.querySelector('[data-player-header-id="p1"]') as HTMLElement;
const columnHeader = () => document.querySelector('#row-col-1 > div') as HTMLElement;
const isCellInputOpen = () => modalStack().includes('session-input-panel');

/** A mouse press as a browser runs it: an uncancelled mousedown moves focus away from the title. */
const pressWithMouse = (target: HTMLElement) => {
  act(() => {
    if (fireEvent.mouseDown(target)) (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.mouseUp(target);
    fireEvent.click(target);
  });
};

/** A finger tap: compatibility mouse events and the click follow only an uncancelled touchend. */
const tapWithFinger = (target: HTMLElement) => {
  const touch = { identifier: 7, clientX: 40, clientY: 40 };
  act(() => {
    fireEvent.touchStart(target, { touches: [touch], changedTouches: [touch] });
    const notCancelled = fireEvent.touchEnd(target, { touches: [], changedTouches: [touch] });
    if (notCancelled) pressWithMouse(target);
  });
};

describe('SessionView ends title editing on a score-sheet tap (UX-008)', () => {
  beforeEach(() => {
    _resetActiveCountForTesting();
    localStorage.setItem('app_edit_mode', 'true');
    window.history.replaceState({ page: 'score-sheet' }, '');
  });

  afterEach(async () => {
    cleanup();
    await settle(150);
    _resetActiveCountForTesting();
    localStorage.removeItem('app_edit_mode');
  });

  const expectRenameEndedOnly = async (onUpdateTemplate: ReturnType<typeof vi.fn>, name: string) => {
    expect(titleInput()).toBeNull();
    expect(onUpdateTemplate.mock.calls.map(([template]) => template.name)).toEqual([name]);
    await settle();
    expect(isCellInputOpen()).toBe(false);
    expect(screen.queryByText('Edit Column')).toBeNull();
    expect(modalStack()).toEqual([]);
    expect(window.history.state).toEqual({ page: 'score-sheet' });
  };

  it.each([
    ['a finger tap', tapWithFinger],
    ['a mouse click', pressWithMouse],
  ])('%s on a score cell only ends title editing; the next one opens the cell', async (_label, press) => {
    const onUpdateTemplate = vi.fn();
    renderSession({ onUpdateTemplate });
    await settle();

    await startRename('Tapped Away');
    expect(modalStack()).toEqual(['session-title-edit']);
    press(scoreCell());
    await expectRenameEndedOnly(onUpdateTemplate, 'Tapped Away');

    press(scoreCell());
    await settle();
    expect(isCellInputOpen()).toBe(true);
    expect(window.history.state).toEqual({ modal: 'session-input-panel' });

    act(() => window.history.back());
    await settle();
    expect(isCellInputOpen()).toBe(false);
    expect(modalStack()).toEqual([]);
    expect(window.history.state).toEqual({ page: 'score-sheet' });
  });

  it.each([
    ['player header', playerHeader],
    ['column header', columnHeader],
  ])('a finger tap or click on the %s only ends title editing', async (_label, target) => {
    for (const press of [tapWithFinger, pressWithMouse]) {
      const onUpdateTemplate = vi.fn();
      const view = renderSession({ onUpdateTemplate });
      await settle();

      await startRename('Header Tap');
      press(target());
      await expectRenameEndedOnly(onUpdateTemplate, 'Header Tap');
      view.unmount();
      await settle(150);
      _resetActiveCountForTesting();
    }
  });

  it('a drag across the score sheet does not end title editing', async () => {
    const onUpdateTemplate = vi.fn();
    renderSession({ onUpdateTemplate });
    await settle();

    const input = await startRename('Still Typing');
    const cell = scoreCell();
    act(() => {
      fireEvent.touchStart(cell, { touches: [{ identifier: 3, clientX: 40, clientY: 40 }] });
      fireEvent.touchMove(cell, { touches: [{ identifier: 3, clientX: 40, clientY: 140 }] });
      fireEvent.touchEnd(cell, { touches: [], changedTouches: [{ identifier: 3, clientX: 40, clientY: 140 }] });
    });
    await settle();

    expect(input.isConnected).toBe(true);
    expect(onUpdateTemplate).not.toHaveBeenCalled();
    expect(isCellInputOpen()).toBe(false);
    expect(modalStack()).toEqual(['session-title-edit']);
  });
});

const setViewportHeight = (height: number) => {
  act(() => {
    (window.visualViewport as VisualViewport & { height: number }).height = height;
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
};
const inputPanel = () => document.querySelector('[data-session-input-panel="true"]') as HTMLElement;
const totalsBar = () => document.getElementById('live-totals-bar') as HTMLElement;
const expectPanelAndTotalsHidden = (hidden: boolean) => {
  expect(inputPanel().className).toContain(hidden ? 'translate-y-full' : 'translate-y-0');
  expect(totalsBar().className).toContain(hidden ? 'opacity-0' : 'opacity-100');
};
const renderShortSession = (overrides: Partial<React.ComponentProps<typeof SessionView>> = {}) => {
  const template = makeTemplate();
  return renderSession({ template: { ...template, columns: template.columns.slice(0, 4) }, ...overrides });
};

// Android's Back can close the keyboard without blurring the title input (UX-010).
describe('SessionView ends title editing when the keyboard is dismissed (UX-010)', () => {
  const originalViewportHeight = window.visualViewport!.height;

  beforeEach(() => {
    _resetActiveCountForTesting();
    localStorage.setItem('app_edit_mode', 'true');
    window.history.replaceState({ page: 'score-sheet' }, '');
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 800 });
    (window.visualViewport as VisualViewport & { height: number }).height = 800;
  });

  afterEach(async () => {
    cleanup();
    await settle(150);
    _resetActiveCountForTesting();
    localStorage.removeItem('app_edit_mode');
    (window.visualViewport as VisualViewport & { height: number }).height = originalViewportHeight;
    delete (document.documentElement as unknown as Record<string, unknown>).clientHeight;
  });

  it('commits the draft, ends editing and brings back the panel and totals bar', async () => {
    const onUpdateTemplate = vi.fn();
    renderShortSession({ onUpdateTemplate });
    await settle();

    const input = await startRename('Keyboard Closed');
    expect(document.activeElement).toBe(input);
    expectPanelAndTotalsHidden(true);

    setViewportHeight(500);
    expect(input.isConnected).toBe(true);
    setViewportHeight(800);

    expect(titleInput()).toBeNull();
    expect(onUpdateTemplate.mock.calls.map(([template]) => template.name)).toEqual(['Keyboard Closed']);
    expectPanelAndTotalsHidden(false);
    await settle();
    expect(modalStack()).toEqual([]);
    expect(window.history.state).toEqual({ page: 'score-sheet' });
  });

  it('keeps editing when the keyboard was never detected open', async () => {
    const onUpdateTemplate = vi.fn();
    renderShortSession({ onUpdateTemplate });
    await settle();

    const input = await startRename('Still Editing');
    setViewportHeight(780); // Below the keyboard threshold, e.g. browser chrome.
    setViewportHeight(800);
    await settle();

    expect(input.isConnected).toBe(true);
    expect(onUpdateTemplate).not.toHaveBeenCalled();
    expectPanelAndTotalsHidden(true);
    expect(modalStack()).toEqual(['session-title-edit']);
  });

  it('commits once when the same Back also closes the title history entry', async () => {
    const onUpdateTemplate = vi.fn();
    const onExit = vi.fn();
    renderShortSession({ onUpdateTemplate, onExit });
    await settle();

    await startRename('Back Twice');
    setViewportHeight(500);
    act(() => window.history.back());
    setViewportHeight(800);
    await settle();

    expect(titleInput()).toBeNull();
    expect(onUpdateTemplate.mock.calls.map(([template]) => template.name)).toEqual(['Back Twice']);
    expect(modalStack()).toEqual([]);
    expect(window.history.state).toEqual({ page: 'score-sheet' });
    expect(onExit).not.toHaveBeenCalled(); // The Back does not also leave the score sheet.
  });
});
