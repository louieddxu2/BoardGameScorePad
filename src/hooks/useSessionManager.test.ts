import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useSessionManager } from './useSessionManager';
import type { GameTemplate, GameSession, HistoryRecord } from '../types';
import * as scoring from '../utils/scoring';

type SessionStore = Map<string, GameSession>;
type HistoryStore = Map<string, HistoryRecord>;

const hoisted = vi.hoisted(() => {
  const sessionStore: SessionStore = new Map();
  const historyStore: HistoryStore = new Map();
  const templatePrefStore = new Map<string, any>();

  const dbMock = {
    transaction: vi.fn(async (_mode: string, ...tablesAndCallback: unknown[]) => {
      const callback = tablesAndCallback[tablesAndCallback.length - 1] as () => Promise<void>;
      return callback();
    }),
    templatePrefs: {
      get: vi.fn(async (id: string) => templatePrefStore.get(id)),
      put: vi.fn(async (pref: any) => {
        templatePrefStore.set(pref.templateId, pref);
      }),
    },
    multiplayerRooms: {
      where: vi.fn(() => ({ equals: () => ({ and: () => ({ first: async (): Promise<unknown> => undefined }) }) })),
    },
    sessions: {
      get: vi.fn(async (id: string) => sessionStore.get(id)),
      put: vi.fn(async (session: GameSession) => {
        sessionStore.set(session.id, session);
      }),
      delete: vi.fn(async (id: string) => {
        sessionStore.delete(id);
      }),
      update: vi.fn(async (id: string, patch: Partial<GameSession>) => {
        const cur = sessionStore.get(id);
        if (cur) sessionStore.set(id, { ...cur, ...patch });
      }),
      where: vi.fn(() => ({
        equals: vi.fn(() => ({
          and: vi.fn(() => ({
            first: vi.fn(async () => undefined),
          })),
        })),
      })),
    },
    history: {
      put: vi.fn(async (record: HistoryRecord) => {
        historyStore.set(record.id, record);
      }),
      update: vi.fn(async (id: string, patch: Partial<HistoryRecord>) => {
        const cur = historyStore.get(id);
        if (cur) historyStore.set(id, { ...cur, ...patch });
      }),
    },
    historySnapshots: {},
    builtins: {
      get: vi.fn(async (_id: string): Promise<GameTemplate | null> => null),
    },
    officialVersions: {
      get: vi.fn(async () => undefined),
      put: vi.fn(async () => undefined),
    },
    templates: {
      update: vi.fn(async () => undefined),
      put: vi.fn(async () => undefined),
    },
  };

  const showToastMock = vi.fn();
  const cleanSessionArtifactsMock = vi.fn(async () => undefined);
  const cleanupDisposableTemplateMock = vi.fn(async () => undefined);
  const processGameEndMock = vi.fn(async () => undefined);

  return {
    sessionStore,
    historyStore,
    templatePrefStore,
    dbMock,
    showToastMock,
    cleanSessionArtifactsMock,
    cleanupDisposableTemplateMock,
    processGameEndMock,
  };
});

vi.mock('../db', () => ({ db: hoisted.dbMock }));
vi.mock('../services/historySnapshots', () => ({
  prepareHistoryWrite: async (record: HistoryRecord) => record,
  writePreparedHistory: (record: HistoryRecord) => hoisted.dbMock.history.put(record),
}));
vi.mock('../hooks/useToast', () => ({
  useToast: () => ({ showToast: hoisted.showToastMock }),
}));
vi.mock('./useConfirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }));
vi.mock('../hooks/useLibrary', () => ({
  useLibrary: () => ({ updatePlayer: vi.fn() }),
}));
vi.mock('../i18n/session', () => ({
  useSessionTranslation: () => ({
    t: (key: string) => (key === 'player_default_name' ? 'Player' : key),
  }),
}));
vi.mock('../services/imageService', () => ({
  imageService: {
    getImage: vi.fn(async () => null),
    deleteImage: vi.fn(async () => undefined),
    saveImage: vi.fn(async () => ({ id: 'img_1' })),
    base64ToBlob: vi.fn(() => new Blob()),
  },
}));
vi.mock('../services/googleDrive', () => ({
  googleDriveService: {
    createActiveSessionFolder: vi.fn(async () => 'folder_1'),
    backupActiveSession: vi.fn(async () => ({ folderId: 'folderId', updatedSession: {} })),
    backupHistoryRecord: vi.fn(async () => ({ folderId: 'folderId', updatedRecord: {} })),
    moveSessionToHistory: vi.fn(async () => undefined),
    backupTemplate: vi.fn(async (t: any) => t),
  },
}));
vi.mock('../services/cleanupService', () => ({
  cleanupService: {
    cleanSessionArtifacts: hoisted.cleanSessionArtifactsMock,
    cleanupDisposableTemplate: hoisted.cleanupDisposableTemplateMock,
  },
}));
vi.mock('../services/relationshipService', () => ({
  relationshipService: {
    processGameEnd: hoisted.processGameEndMock,
  },
}));
vi.mock('../features/recommendation/SessionPlayerInitializer', () => ({
  applyRecommendationsToPlayers: vi.fn(async (session: GameSession) => session.players),
}));

describe('useSessionManager', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  beforeEach(() => {
    hoisted.sessionStore.clear();
    hoisted.historyStore.clear();
    hoisted.templatePrefStore.clear();
    hoisted.showToastMock.mockClear();
    hoisted.cleanSessionArtifactsMock.mockClear();
    hoisted.cleanupDisposableTemplateMock.mockClear();
    hoisted.processGameEndMock.mockClear();

    Object.values(hoisted.dbMock).forEach((table: any) => {
      Object.values(table).forEach((fn: any) => {
        if (typeof fn?.mockClear === 'function') fn.mockClear();
      });
    });
  });

  it('opens a built-in board with a legacy formula without saving a template copy', async () => {
    const template: GameTemplate = {
      id: 'Built-in-weighted-sum',
      name: 'Built-in weighted sum',
      createdAt: 1,
      columns: [{
        id: 'score', name: 'Score', formula: '(a1+next)×c1', constants: { c1: 2 },
        inputType: 'keypad', isScoring: true,
      }],
    };
    hoisted.dbMock.builtins.get.mockResolvedValueOnce(template);
    const { result } = renderHook(() => useSessionManager({
      getTemplate: async id => id === template.id ? template : null,
      activeSessions: [],
      isCloudEnabled: () => false,
      pinnedIds: [],
    }));

    await act(async () => { await result.current.startSession(template, 2); });

    expect(result.current.currentSession?.templateId).toBe(template.id);
    expect(result.current.activeTemplate?.columns[0].formula).toBe('(a1+next)×c1');
    expect(hoisted.dbMock.templates.put).not.toHaveBeenCalled();
    expect(hoisted.dbMock.templates.update).not.toHaveBeenCalled();
  });

  it('forgets stale mode preferences on a plain board but remembers explicitly disabling all modes', async () => {
    const score = { id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true } as GameTemplate['columns'][number];
    const plain: GameTemplate = { id: 'upgrade', name: 'Upgrade', createdAt: 1, columns: [score] };
    const modular: GameTemplate = {
      ...plain,
      scoreboardModes: {
        options: [{ id: 'a', name: 'A', inBase: true }],
        columns: [{ requiredModeIds: ['a'], column: { ...score, id: 'sa', name: 'SA' } }],
      },
    };
    let stored = plain;
    const { result } = renderHook(() => useSessionManager({
      getTemplate: async () => stored, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [],
    }));
    const prefs = () => hoisted.templatePrefStore.get(plain.id);
    hoisted.templatePrefStore.set(plain.id, { templateId: plain.id, lastModeIds: [] });
    await act(async () => { await result.current.startSession(plain, 2); });
    await act(async () => { await result.current.saveToHistory(); });
    expect(prefs()).not.toHaveProperty('lastModeIds');
    expect(prefs().lastPlayerCount).toBe(2);

    stored = modular;
    await act(async () => { await result.current.startSession(modular, 2); });
    expect(result.current.currentSession?.enabledModeIds).toEqual(['a']);
    await act(async () => { await result.current.exitSession({ location: 'Office' }); });
    expect(prefs()).not.toHaveProperty('lastModeIds');

    await act(async () => { await result.current.startSession(modular, 2); });
    act(() => { result.current.updateSession({ ...result.current.currentSession!, enabledModeIds: [] }); });
    await act(async () => { await result.current.saveToHistory(); });
    expect(prefs().lastModeIds).toEqual([]);
    expect(prefs().modesTurnedOff).toBe(true);
    await act(async () => { await result.current.startSession(modular, 2); });
    expect(result.current.currentSession?.enabledModeIds ?? []).toEqual([]);
  });

  it('starts a new play with the expansions of the last saved one and records them on save', async () => {
    const score = { id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true } as GameTemplate['columns'][number];
    const template: GameTemplate = {
      id: 'tpl_modes', name: 'Modular', createdAt: 1, columns: [score],
      scoreboardModes: {
        options: [{ id: 'a', name: 'A', inBase: true }, { id: 'b', name: 'B' }],
        columns: [
          { requiredModeIds: ['a'], column: { ...score, id: 'sa', name: 'SA' } },
          { requiredModeIds: ['b'], column: { ...score, id: 'sb', name: 'SB' } },
        ],
      },
    };
    const getTemplate = vi.fn(async (id: string) => (id === template.id ? template : null));
    const { result } = renderHook(() => useSessionManager({ getTemplate, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [] }));

    await act(async () => { await result.current.startSession(template, 2); });
    expect(result.current.currentSession?.enabledModeIds).toEqual(['a']);

    hoisted.templatePrefStore.set(template.id, { templateId: template.id, lastModeIds: ['b'] });
    await act(async () => { await result.current.startSession(template, 2); });
    expect(result.current.currentSession).toMatchObject({ enabledModeIds: ['b'], initialModeIds: ['b'] });

    act(() => { result.current.updateSession({ ...result.current.currentSession!, enabledModeIds: ['a', 'b'] }); });
    await act(async () => { await result.current.saveToHistory('Office'); });
    expect(hoisted.templatePrefStore.get(template.id)?.lastModeIds).toEqual(['a', 'b']);
  });

  it('ignores old opponent preferences and only applies explicit opponents to this play', async () => {
    const template: GameTemplate = { id: 'solo', name: 'Solo', columns: [], createdAt: 1 };
    const getTemplate = async () => template;
    const { result } = renderHook(() => useSessionManager({ getTemplate, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [] }));
    hoisted.templatePrefStore.set(template.id, { templateId: template.id, lastSoloOpponentCount: 13 });
    await act(async () => { await result.current.startSession(template, 1, { opponentCount: undefined }); });
    expect(result.current.currentSession?.players).toHaveLength(1);
    await act(async () => { await result.current.startSession(template, 1, { opponentCount: 2 }); });
    expect(result.current.currentSession?.players.filter(p => p.isVirtual)).toHaveLength(2);
    await act(async () => { await result.current.saveToHistory('Office'); });
    expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBe(1);
    await act(async () => { await result.current.startSession(template, 1); });
    expect(result.current.currentSession?.players).toHaveLength(1);
    await act(async () => { await result.current.startSession(template, 1, { opponentCount: 0 }); });
    expect(result.current.currentSession?.players).toHaveLength(1);
    await act(async () => { await result.current.startSession(template, 2); });
    expect(result.current.currentSession?.players).toHaveLength(2);
  });

  it('records the final player count only when saving to history and clears runtime state', async () => {
    const template: GameTemplate = {
      id: 'tpl_1',
      name: 'Test Game',
      columns: [
        {
          id: 'score',
          name: 'Score',
          formula: 'a1',
          inputType: 'keypad',
          isScoring: true,
        },
      ],
      createdAt: Date.now(),
      lastPlayerCount: 3,
    };
    hoisted.templatePrefStore.set(template.id, {
      templateId: template.id, lastPlayerCount: 3, defaultScoringRule: 'LOWEST_WINS', updatedAt: 1,
    });

    const getTemplate = vi.fn(async (id: string) => (id === template.id ? template : null));

    const { result } = renderHook(() =>
      useSessionManager({
        getTemplate,
        activeSessions: [],
        isCloudEnabled: () => false,
        pinnedIds: [],
      })
    );

    let sessionId: string | null = null;
    await act(async () => {
      sessionId = await result.current.startSession(template, 4, { scoringRule: 'HIGHEST_WINS' });
    });

    expect(sessionId).toBeTruthy();
    expect(result.current.currentSession?.players).toHaveLength(4);
    expect(result.current.activeTemplate?.lastPlayerCount).toBe(3);
    expect(hoisted.templatePrefStore.get(template.id)).toMatchObject({
      lastPlayerCount: 3, defaultScoringRule: 'HIGHEST_WINS',
    });

    const started = result.current.currentSession!;
    const updatedSession: GameSession = {
      ...started,
      photos: ['photo-1'],
      photoContentIds: { 'photo-1': 'revision-1' },
      photoCloudIds: { 'photo-1@revision-1': 'cloud-photo-1' },
      players: started.players.slice(0, 2).map((p, i) =>
        i === 0
          ? { ...p, scores: { score: { parts: [10] } } }
          : p
      ),
    };

    act(() => {
      result.current.updateSession(updatedSession);
    });

    expect(result.current.currentSession?.players.map(player => player.totalScore)).toEqual([10, 0]);
    expect(result.current.currentSession?.winnerIds).toEqual([started.players[0].id]);
    expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBe(3);

    await act(async () => {
      await result.current.saveToHistory('Office');
    });

    expect(hoisted.dbMock.history.put).toHaveBeenCalledTimes(1);
    expect(hoisted.dbMock.sessions.delete).toHaveBeenCalledWith(sessionId);
    expect(hoisted.dbMock.transaction).toHaveBeenCalledWith(
      'rw',
      hoisted.dbMock.history,
      hoisted.dbMock.historySnapshots,
      hoisted.dbMock.sessions,
      hoisted.dbMock.templatePrefs,
      expect.any(Function),
    );
    expect(hoisted.historyStore.has(sessionId!)).toBe(true);

    const saved = hoisted.historyStore.get(sessionId!)!;
    expect(saved.location).toBe('Office');
    expect(saved.photos).toEqual(['photo-1']);
    expect(saved.photoContentIds).toEqual({ 'photo-1': 'revision-1' });
    expect(saved.photoCloudIds).toEqual({ 'photo-1@revision-1': 'cloud-photo-1' });
    expect(saved.players[0].scores.score.parts[0]).toBe(10);
    expect(saved.snapshotTemplate?.lastPlayerCount).toBe(2);
    expect(hoisted.templatePrefStore.get(template.id)).toMatchObject({
      lastPlayerCount: 2, defaultScoringRule: 'HIGHEST_WINS', updatedAt: saved.endTime,
    });
    expect(hoisted.processGameEndMock).toHaveBeenCalledTimes(1);
    expect(hoisted.cleanupDisposableTemplateMock).toHaveBeenCalledTimes(1);

    expect(result.current.currentSession).toBeNull();
    expect(result.current.activeTemplate).toBeNull();
  });

  it('keeps the previous player count and active session if saving history fails', async () => {
    const template: GameTemplate = {
      id: 'tpl_failed_history', name: 'Failed History', createdAt: 1,
      columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }],
    };
    hoisted.templatePrefStore.set(template.id, { templateId: template.id, lastPlayerCount: 3 });
    const { result } = renderHook(() => useSessionManager({
      getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [],
    }));
    await act(async () => { await result.current.startSession(template, 2); });
    const session = result.current.currentSession!;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    hoisted.dbMock.history.put.mockRejectedValueOnce(new Error('history storage failed'));

    await act(async () => { await result.current.saveToHistory(); });

    expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBe(3);
    expect(hoisted.historyStore.has(session.id)).toBe(false);
    expect(hoisted.dbMock.sessions.delete).not.toHaveBeenCalled();
    expect(result.current.currentSession).toBe(session);
    expect(hoisted.showToastMock).toHaveBeenCalledWith({ message: 'msg_session_save_failed', type: 'error' });
  });

  it('keeps a pinned simple template when saving a game to history', async () => {
    const template: GameTemplate = {
      id: 'tpl_pinned_simple',
      name: 'Pinned Simple Game',
      columns: [],
      createdAt: Date.now(),
    };

    const { result } = renderHook(() =>
      useSessionManager({
        getTemplate: async () => template,
        activeSessions: [],
        isCloudEnabled: () => false,
        pinnedIds: [template.id],
      })
    );

    let sessionId: string | null = null;
    await act(async () => {
      sessionId = await result.current.startSession(template, 2);
    });
    expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBeUndefined();
    await act(async () => { await result.current.saveToHistory(); });

    expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBe(2);
    expect(hoisted.cleanupDisposableTemplateMock).toHaveBeenCalledWith(template.id, [template.id]);
    expect(hoisted.historyStore.get(sessionId!)?.snapshotTemplate).toEqual(
      expect.objectContaining({ id: template.id })
    );
  });

  it('keeps a renamed opponent on exit with no score or location, but discards an untouched setup', async () => {
    const template: GameTemplate = { id: 'solo-exit', name: 'Solo', columns: [], createdAt: 1 };
    const { result } = renderHook(() => useSessionManager({
      getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [],
    }));
    await act(async () => { await result.current.startSession(template, 1, { opponentCount: 1 }); });
    const emptyId = result.current.currentSession!.id;
    await act(async () => { await result.current.exitSession(); });
    expect(hoisted.sessionStore.has(emptyId)).toBe(false);

    await act(async () => { await result.current.startSession(template, 1, { opponentCount: 1 }); });
    const session = result.current.currentSession!;
    const players = session.players.map(p => p.isVirtual ? { ...p, name: 'Automa', isIdentityManuallySet: true } : p);
    act(() => result.current.updateSession({ ...session, players }));
    await act(async () => { await result.current.exitSession(); });
    expect(hoisted.sessionStore.get(session.id)?.players[1]).toMatchObject({ isVirtual: true, name: 'Automa' });
    expect(hoisted.historyStore.size).toBe(0);
  });

  it('keeps the previous player count when exiting an unfinished game', async () => {
    const template: GameTemplate = {
      id: 'tpl_unfinished', name: 'Unfinished', createdAt: 1,
      columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }],
    };
    hoisted.templatePrefStore.set(template.id, { templateId: template.id, lastPlayerCount: 3 });
    const { result } = renderHook(() => useSessionManager({
      getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [],
    }));
    await act(async () => { await result.current.startSession(template, 2, { location: 'Office' }); });
    const sessionId = result.current.currentSession!.id;

    await act(async () => { await result.current.exitSession(); });

    expect(hoisted.sessionStore.get(sessionId)?.players).toHaveLength(2);
    expect(hoisted.historyStore.size).toBe(0);
    expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBe(3);
  });

  it('does not restore an active session from a pending autosave after saving history', async () => {
    vi.useFakeTimers();
    try {
      const template: GameTemplate = {
        id: 'tpl_autosave', name: 'Autosave', columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }], createdAt: Date.now(),
      };
      const { result } = renderHook(() => useSessionManager({ getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [] }));

      let sessionId: string | null = null;
      await act(async () => { sessionId = await result.current.startSession(template, 1); });
      const updated = { ...result.current.currentSession!, players: [{ ...result.current.currentSession!.players[0], scores: { score: { parts: [5] } } }] };
      act(() => { result.current.updateSession(updated); });

      await act(async () => { await result.current.saveToHistory(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

      expect(hoisted.sessionStore.has(sessionId!)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let a pre-room autosave overwrite confirmed host scores after takeover', async () => {
    vi.useFakeTimers();
    try {
      const template: GameTemplate = { id: 'tpl_takeover', name: 'Takeover', columns: [], createdAt: 1 };
      const { result } = renderHook(() => useSessionManager({
        getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [],
      }));
      await act(async () => { await result.current.startSession(template, 1); });
      const current = result.current.currentSession!;
      act(() => result.current.updateSession({ ...current, name: 'stale' }));
      const confirmed = { ...current, players: [{ ...current.players[0], totalScore: 17 }] };
      hoisted.sessionStore.set(current.id, confirmed);
      hoisted.dbMock.multiplayerRooms.where.mockReturnValueOnce({
        equals: () => ({ and: () => ({ first: async () => ({ role: 'host', sessionId: current.id }) }) }),
      });
      hoisted.dbMock.sessions.put.mockClear();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(hoisted.dbMock.multiplayerRooms.where).toHaveBeenCalledWith('sessionId');
      expect(hoisted.dbMock.sessions.put).not.toHaveBeenCalled();
      expect(hoisted.sessionStore.get(current.id)).toBe(confirmed);
    } finally { vi.useRealTimers(); }
  });

  it('adopts an already-persisted snapshot without recalculation or autosave, then resumes normal local saves', async () => {
    vi.useFakeTimers();
    const calculate = vi.spyOn(scoring, 'calculatePlayerTotal');
    try {
      const template: GameTemplate = {
        id: 'tpl_snapshot', name: 'Snapshot', createdAt: 1,
        columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }],
      };
      const { result } = renderHook(() => useSessionManager({
        getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [],
      }));
      await act(async () => { await result.current.startSession(template, 1); });
      const current = result.current.currentSession!;
      const persisted: GameSession = {
        ...current, lastUpdatedAt: 17, winnerIds: [current.players[0].id],
        players: [{ ...current.players[0], scores: { score: { parts: [7] } }, totalScore: 7 }],
      };
      hoisted.sessionStore.set(persisted.id, persisted);
      hoisted.dbMock.sessions.put.mockClear();
      calculate.mockClear();

      act(() => { result.current.updateSession(persisted, { alreadyPersisted: true }); });

      expect(result.current.currentSession).toBe(persisted);
      expect(calculate).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(hoisted.dbMock.sessions.put).not.toHaveBeenCalled();
      expect(hoisted.sessionStore.get(persisted.id)).toBe(persisted);

      act(() => {
        result.current.updateSession({
          ...persisted, players: [{ ...persisted.players[0], scores: { score: { parts: [9] } } }],
        });
      });
      expect(calculate).toHaveBeenCalledTimes(1);
      expect(result.current.currentSession?.players[0].totalScore).toBe(9);
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(hoisted.dbMock.sessions.put).toHaveBeenCalledExactlyOnceWith(result.current.currentSession);
    } finally {
      calculate.mockRestore();
      vi.useRealTimers();
    }
  });

  it('discards the exact active session by ID and cancels its pending autosave', async () => {
    vi.useFakeTimers();
    try {
      const template: GameTemplate = {
        id: 'tpl_discard', name: 'Discard', createdAt: Date.now(),
        columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }],
      };
      hoisted.templatePrefStore.set(template.id, { templateId: template.id, lastPlayerCount: 3 });
      const { result } = renderHook(() => useSessionManager({ getTemplate: async () => template, activeSessions: [], isCloudEnabled: () => false, pinnedIds: [] }));

      let sessionId: string | null = null;
      await act(async () => { sessionId = await result.current.startSession(template, 1); });
      expect(sessionId).toBeTruthy();

      await act(async () => { await result.current.discardSessionById(sessionId!); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

      expect(hoisted.dbMock.sessions.delete).toHaveBeenCalledWith(sessionId);
      expect(hoisted.sessionStore.has(sessionId!)).toBe(false);
      expect(hoisted.templatePrefStore.get(template.id)?.lastPlayerCount).toBe(3);
      expect(result.current.currentSession).toBeNull();
      expect(result.current.activeTemplate).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resumes legacy data without rewriting storage, then saves migrated fields on a local edit', async () => {
    vi.useFakeTimers();
    const template: GameTemplate = {
      id: 'legacy-board', name: 'Legacy Board', bggId: '123', createdAt: 1,
      columns: [{ id: 'score', name: 'Score', formula: 'a1', inputType: 'keypad', isScoring: true }],
    };
    const saved: GameSession = {
      id: 'legacy-game', templateId: template.id, name: '', startTime: 1, status: 'active',
      players: [{ id: 'p1', name: 'A', color: 'transparent', scores: { score: 7 as any }, totalScore: 7 }],
    };
    hoisted.sessionStore.set(saved.id, saved);
    const { result, unmount } = renderHook(() => useSessionManager({
      getTemplate: async () => template, activeSessions: [saved], isCloudEnabled: () => false, pinnedIds: [],
    }));
    try {
      await act(async () => { expect(await result.current.resumeSessionById(saved.id)).toBe(true); });
      expect(result.current.currentSession).toMatchObject({
        name: template.name, bggId: '123', winnerIds: ['p1'], lastUpdatedAt: expect.any(Number),
        players: [{ scores: { score: { parts: [7] } } }],
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(hoisted.dbMock.sessions.put).not.toHaveBeenCalled();
      expect(hoisted.sessionStore.get(saved.id)).toEqual(saved);
      expect(saved.players[0].scores.score).toBe(7);
      expect(saved.name).toBe('');

      act(() => { result.current.updateSession({ ...result.current.currentSession!, note: 'Local edit' }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(hoisted.dbMock.sessions.put).toHaveBeenCalledExactlyOnceWith(result.current.currentSession);
      expect(hoisted.sessionStore.get(saved.id)).toMatchObject({
        name: template.name, bggId: '123', note: 'Local edit', players: [{ scores: { score: { parts: [7] } } }],
      });
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('resumes the requested active session by ID when multiple sessions use one template', async () => {
    const template: GameTemplate = {
      id: 'tpl_1', name: 'Test Game', columns: [], createdAt: Date.now(),
    };
    const firstSession: GameSession = {
      id: 'session_1', templateId: template.id, name: template.name, startTime: 1,
      players: [], status: 'active', scoringRule: 'HIGHEST_WINS',
    };
    const requestedSession: GameSession = {
      ...firstSession, id: 'session_2', startTime: 2,
    };
    hoisted.sessionStore.set(firstSession.id, firstSession);
    hoisted.sessionStore.set(requestedSession.id, requestedSession);

    const { result } = renderHook(() =>
      useSessionManager({
        getTemplate: async () => template,
        activeSessions: [firstSession, requestedSession],
        isCloudEnabled: () => false,
        pinnedIds: [],
      })
    );

    let didResume = false;
    await act(async () => {
      didResume = await result.current.resumeSessionById('session_2');
    });

    expect(didResume).toBe(true);
    expect(result.current.currentSession?.id).toBe('session_2');
    expect(result.current.activeTemplate?.id).toBe(template.id);
  });
});

