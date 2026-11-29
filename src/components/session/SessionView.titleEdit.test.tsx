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
