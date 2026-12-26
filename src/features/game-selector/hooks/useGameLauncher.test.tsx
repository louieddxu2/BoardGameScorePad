import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../db';
import type { GameTemplate } from '../../../types';
import type { GameOption } from '../types';
import { useGameLauncher } from './useGameLauncher';

vi.mock('../../../hooks/useToast', () => ({
  useToast: () => ({ showToast: vi.fn() })
}));
vi.mock('../../../i18n/app', () => ({
  useAppTranslation: () => ({ t: (key: string) => key })
}));
vi.mock('../../../i18n/officialBoards', () => ({
  useOfficialBoardsTranslation: () => ({ t: (key: string) => key })
}));

describe('useGameLauncher loading-state identity', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('reuses a verified existing board instead of creating a new simple template', async () => {
    const board = { id: 'board-123', name: 'Shared Name', columns: [], createdAt: 1 } as GameTemplate;
    const option: GameOption = {
      uid: 'saved-game', savedGameId: 'saved-game', displayName: 'Shared Name',
      ambiguousName: true, nameMatchPending: true, lastUsed: 5000, usageCount: 1,
      isPinned: false, defaultPlayerCount: 4, defaultScoringRule: 'HIGHEST_WINS',
      _searchTokens: ['Shared Name']
    };
    const onGetFullTemplate = vi.fn(async () => board);
    const onTemplateSave = vi.fn();
    const onGameStart = vi.fn();
    vi.spyOn(db.templatePrefs, 'put').mockResolvedValue('board-123');
    const { result } = renderHook(() => useGameLauncher({
      allVisibleTemplates: [], onGetFullTemplate, onTemplateSave, onGameStart
    }));

    await act(async () => { await result.current.handlePanelStart(option, 4, ''); });

    expect(onGetFullTemplate).toHaveBeenCalledWith('shortcut:saved-game', {
      gameName: 'Shared Name', bggId: undefined,
      ambiguousName: true, nameMatchPending: true
    });
    expect(onTemplateSave).not.toHaveBeenCalled();
    expect(onGameStart).toHaveBeenCalledWith(board, 4, '', undefined, undefined);
    expect(db.templatePrefs.put).not.toHaveBeenCalled();
  });

  it('starts a new simple board without persisting an unfinished player count', async () => {
    const option: GameOption = {
      uid: 'saved-game', savedGameId: 'saved-game', displayName: 'Simple Game',
      lastUsed: 5000, usageCount: 1, isPinned: false,
      defaultPlayerCount: 4, defaultScoringRule: 'HIGHEST_WINS', _searchTokens: ['Simple Game'],
    };
    const onTemplateSave = vi.fn();
    const onGameStart = vi.fn();
    const putPreference = vi.spyOn(db.templatePrefs, 'put');
    const { result } = renderHook(() => useGameLauncher({
      allVisibleTemplates: [], onGetFullTemplate: vi.fn(async () => null), onTemplateSave, onGameStart,
    }));

    await act(async () => { await result.current.handlePanelStart(option, 2, ''); });

    const created = onTemplateSave.mock.calls[0][0] as GameTemplate;
    expect(created).not.toHaveProperty('lastPlayerCount');
    expect(onGameStart).toHaveBeenCalledWith(created, 2, '', undefined, undefined);
    expect(putPreference).not.toHaveBeenCalled();
  });
});

describe('useGameLauncher matched BGG ID', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  const board = { id: 'my-board', name: '羊駝山谷', columns: [], createdAt: 1 } as GameTemplate;
  const optionFor = (extra: Partial<GameOption> = {}): GameOption => ({
    uid: 'my-board', templateId: 'my-board', displayName: '羊駝山谷', bggId: '330038',
    lastUsed: 0, usageCount: 0, isPinned: false, defaultPlayerCount: 4,
    defaultScoringRule: 'HIGHEST_WINS', _searchTokens: ['羊駝山谷'], ...extra,
  });
  const start = async (option: GameOption, template: GameTemplate = board, stored: GameTemplate | null = template) => {
    const onGetFullTemplate = vi.fn(async () => stored);
    const onTemplateSave = vi.fn();
    const onGameStart = vi.fn();
    const { result } = renderHook(() => useGameLauncher({
      allVisibleTemplates: [template], onGetFullTemplate, onTemplateSave, onGameStart,
    }));
    await act(async () => { await result.current.handlePanelStart(option, 3, ''); });
    return { onGetFullTemplate, onTemplateSave, onGameStart };
  };

  it('saves the matched BGG ID to a board that has none and starts with it', async () => {
    vi.spyOn(db.builtins, 'get').mockResolvedValue(undefined);
    const { onTemplateSave, onGameStart } = await start(optionFor());
    expect(onTemplateSave).toHaveBeenCalledWith({ ...board, bggId: '330038' });
    expect(onGameStart.mock.calls[0][0]).toEqual({ ...board, bggId: '330038' });
  });

  it('leaves the board alone when the name match is not certain', async () => {
    vi.spyOn(db.builtins, 'get').mockResolvedValue(undefined);
    const { onTemplateSave, onGameStart } = await start(optionFor({ ambiguousName: true }));
    expect(onTemplateSave).not.toHaveBeenCalled();
    expect(onGameStart.mock.calls[0][0]).toBe(board);
  });

  it('keeps a BGG ID the board already has', async () => {
    const own = { ...board, bggId: '1' };
    const { onGetFullTemplate, onTemplateSave, onGameStart } = await start(optionFor(), own);
    expect(onGetFullTemplate).not.toHaveBeenCalled();
    expect(onTemplateSave).not.toHaveBeenCalled();
    expect(onGameStart.mock.calls[0][0]).toBe(own);
  });

  it('respects a BGG ID added since the library summary was loaded', async () => {
    const updated = { ...board, bggId: '42' };
    const { onTemplateSave, onGameStart } = await start(optionFor(), board, updated);
    expect(onTemplateSave).not.toHaveBeenCalled();
    expect(onGameStart.mock.calls[0][0]).toBe(updated);
  });

  it('does not recreate a missing board from its summary', async () => {
    const { onTemplateSave, onGameStart } = await start(optionFor(), board, null);
    expect(onTemplateSave).not.toHaveBeenCalled();
    expect(onGameStart).not.toHaveBeenCalled();
  });

  it('does not change a built-in board', async () => {
    vi.spyOn(db.builtins, 'get').mockResolvedValue(board as never);
    const { onTemplateSave } = await start(optionFor());
    expect(onTemplateSave).not.toHaveBeenCalled();
  });
});
