import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameTemplate, SavedListItem } from '../../types';
import { LanguageProvider } from '../../i18n';
import { setCloudDataEnabled } from '../../features/cloud-data/cloudDataPreference';
import type { BggGameSummary } from '../../utils/extractDataSummaries';
import { useGameOptionsQuery as useOptions } from './useGameOptionsQuery';
import { getSearchResults } from '../../features/game-selector/utils/sortStrategies';
import { getRecentOptions } from '../../features/game-selector/utils/recentGameOptions';
import { gameEntriesFromBoards } from '../../features/official-boards/gameCatalog';
import type { OfficialCatalogEntry } from '../../features/official-boards/types';

const fixtures = vi.hoisted(() => ({
  templates: [] as GameTemplate[],
  systemTemplates: [] as GameTemplate[],
  hiddenTemplateIdentities: [] as Pick<GameTemplate, 'id' | 'name' | 'bggId'>[],
  templatesLoaded: true,
  savedGames: [] as SavedListItem[],
  savedGamesLoaded: true,
  bggGames: [] as BggGameSummary[] | undefined,
  officialCatalog: [] as unknown[],
}));

// Fixtures list boards; the game catalog groups them into one entry per BGG ID. Each set of
// fixtures gets one grouped array, so the hook sees the same array across renders.
const groupedGames = new WeakMap<unknown[], unknown[]>();
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: (query: () => unknown, [enabled]: [boolean]) => {
    if (!enabled) return undefined;
    if (!String(query).includes('gameCatalog')) return fixtures.bggGames;
    if (!groupedGames.has(fixtures.officialCatalog)) {
      groupedGames.set(fixtures.officialCatalog, gameEntriesFromBoards(fixtures.officialCatalog as OfficialCatalogEntry[]));
    }
    return groupedGames.get(fixtures.officialCatalog);
  },
}));

const useGameOptionsQuery = (query: string, pinnedIds: string[], loadFullDictionary = true) =>
  useOptions(query, pinnedIds, fixtures, true, loadFullDictionary);

describe('useGameOptionsQuery', () => {
  beforeEach(() => {
    document.documentElement.lang = 'zh-TW';
    setCloudDataEnabled(true);
    fixtures.templates = [];
    fixtures.systemTemplates = [];
    fixtures.hiddenTemplateIdentities = [];
    fixtures.templatesLoaded = true;
    fixtures.savedGames = [];
    fixtures.savedGamesLoaded = true;
    fixtures.bggGames = [];
    fixtures.officialCatalog = [];
  });
  afterEach(() => {
    setCloudDataEnabled(false);
    localStorage.removeItem('app_language');
  });

  it('keeps recent game order and exclusions when the full dictionary is opened later', () => {
    fixtures.templates = [
      { id: 'pinned', name: 'Pinned', bggId: '1', createdAt: 1, columns: [] },
      { id: 'active', name: 'Active', bggId: '2', createdAt: 1, columns: [] },
      { id: 'local', name: 'Shared name', bggId: '3', createdAt: 1, columns: [] },
    ];
    fixtures.savedGames = [
      { id: 'played-pinned', name: 'Pinned alias', bggId: '1', lastUsed: 50, usageCount: 1 },
      { id: 'played-active', name: 'Active alias', bggId: '2', lastUsed: 40, usageCount: 1 },
      { id: 'played-local', name: 'Shared name', bggId: '3', lastUsed: 30, usageCount: 1 },
      { id: 'played-alias', name: 'An alias', bggId: '3', lastUsed: 20, usageCount: 1 },
      { id: 'played-other', name: 'Other', bggId: '4', lastUsed: 10, usageCount: 1 },
    ];
    fixtures.bggGames = [{ id: '99', name: 'Shared name', altNames: [], _searchName: 'Shared name', _altNames: '' }];
    const { result, rerender } = renderHook(({ full }) => useGameOptionsQuery('', ['pinned'], full), {
      initialProps: { full: false },
    });
    const recents = () => getRecentOptions(result.current.allOptions, 5, new Set(['active']))
      .map(({ savedGameId, bggId }) => ({ savedGameId, bggId }));
    const first = recents();
    expect(first).toEqual([{ savedGameId: 'played-local', bggId: '3' }, { savedGameId: 'played-other', bggId: '4' }]);
    expect(result.current.recentlyPlayedGamesLoaded).toBe(true);
    expect(result.current.gameOptionsLoaded).toBe(false);
    rerender({ full: true });
    expect(result.current.gameOptionsLoaded).toBe(true);
    expect(recents()).toEqual(first);
  });

  it('waits for the dictionary before resolving a recent without a BGG ID', () => {
    fixtures.savedGames = [{ id: 'legacy', name: 'Same name', lastUsed: 10, usageCount: 1 }];
    fixtures.templates = [{ id: 'same', name: 'Same name', bggId: '1', createdAt: 1, columns: [] }];
    fixtures.bggGames = undefined;
    const { result, rerender } = renderHook(() => useGameOptionsQuery('', [], false));
    expect(result.current.recentlyPlayedGamesLoaded).toBe(false);

    fixtures.bggGames = [{ id: '2', name: 'Different title', altNames: ['Same name'], _searchName: 'Different title', _altNames: 'Same name' }];
    rerender();
    expect(result.current.recentlyPlayedGamesLoaded).toBe(true);
    const recent = getRecentOptions(result.current.allOptions, 5)[0];
    expect(recent).toMatchObject({ savedGameId: 'legacy', ambiguousName: true });
    expect(recent.templateId).toBeUndefined();
  });

  it('uses the full matching order when two recent games have the same timestamp', () => {
    fixtures.savedGames = [
      { id: 'first-play', name: 'First', bggId: '1', lastUsed: 10, usageCount: 2 },
      { id: 'second-play', name: 'Second', bggId: '2', lastUsed: 10, usageCount: 1 },
    ];
    fixtures.bggGames = undefined;
    const { result, rerender } = renderHook(() => useGameOptionsQuery('', [], false));
    expect(result.current.recentlyPlayedGamesLoaded).toBe(false);

    fixtures.bggGames = [{ id: '3', name: 'First', altNames: [], _searchName: 'First', _altNames: '' }];
    rerender();
    expect(result.current.recentlyPlayedGamesLoaded).toBe(true);
    expect(getRecentOptions(result.current.allOptions, 5).map(option => option.savedGameId))
      .toEqual(['second-play', 'first-play']);
  });

  it('lists official boards as cloud-only only after built-ins have loaded', () => {
    const entry = (id: string, name: string) => ({ id, bggId: '1', lang: 'zh-TW', name, version: 0, bundled: true, updatedAt: 1 });
    fixtures.officialCatalog = [entry('Built-in-Local', 'Local Board'), entry('Built-in-Cloud', 'Cloud Board')];
    fixtures.templatesLoaded = false;
    const { result, rerender } = renderHook(() => useGameOptionsQuery('', []));
    expect(result.current.allOptions.filter(o => o.templateId?.startsWith('Built-in-'))).toHaveLength(0);

    fixtures.templatesLoaded = true;
    fixtures.systemTemplates = [{ id: 'Built-in-Local', name: 'Local Board', bggId: '2', columns: [], createdAt: 1 }];
    rerender();
    const local = result.current.allOptions.find(o => o.templateId === 'Built-in-Local');
    const cloud = result.current.allOptions.find(o => o.templateId === 'Built-in-Cloud');
    expect(local?.officialBoardStatus).toBeUndefined();
    expect(cloud?.officialBoardStatus).toBe('needs_download');
  });

  it('keeps local boards and hides cloud-only games and prompts when you opt out', () => {
    fixtures.officialCatalog = [
      { id: 'Built-in-Local', bggId: '1', lang: 'zh-TW', name: 'Local Board', version: 1, bundled: true, updatedAt: 1 },
      { id: 'Built-in-Cloud', bggId: '2', lang: 'zh-TW', name: 'Cloud Board', version: 1, bundled: false, updatedAt: 1 },
    ];
    fixtures.systemTemplates = [{ id: 'Built-in-Local', name: 'Local Board', bggId: '1', columns: [], createdAt: 1 }];
    const pinnedIds: string[] = [];
    localStorage.setItem('app_language', 'zh-TW');
    const { result } = renderHook(() => useGameOptionsQuery('', pinnedIds), { wrapper: LanguageProvider });
    const local = () => result.current.gameOptions.find(o => o.templateId === 'Built-in-Local');

    expect(local()?.officialBoardStatus).toBe('update_available');
    expect(result.current.gameOptions.some(o => o.templateId === 'Built-in-Cloud')).toBe(true);

    act(() => setCloudDataEnabled(false));
    expect(result.current.gameOptionsLoaded).toBe(true);
    expect(local()).toBeDefined();
    expect(local()?.officialBoardStatus).toBeUndefined();
    expect(result.current.gameOptions.some(o => o.templateId === 'Built-in-Cloud')).toBe(false);
  });

  it('lists catalog games in English but only offers English cloud boards', () => {
    fixtures.officialCatalog = [
      { id: 'Built-in-Cloud', bggId: '2', lang: 'zh-TW', name: '雲端', enName: 'Cloud Game', version: 1, bundled: false, updatedAt: 1 },
      { id: 'Built-in-EN-Cloud', bggId: '3', lang: 'en', name: 'English Board', version: 1, bundled: false, updatedAt: 1 },
    ];
    localStorage.setItem('app_language', 'en');
    const { result } = renderHook(() => useGameOptionsQuery('', []), { wrapper: LanguageProvider });
    const option = (bggId: string) => result.current.gameOptions.find(o => o.bggId === bggId);
    expect(option('2')).toMatchObject({ displayName: 'Cloud Game', templateId: undefined });
    expect(option('3')).toMatchObject({ templateId: 'Built-in-EN-Cloud', officialBoardStatus: 'needs_download' });
  });

  it('finds official boards by aliases from the official catalog without a local BGG dictionary', () => {
    fixtures.officialCatalog = [{
      id: 'Built-in-Concordia', bggId: '124361', lang: 'zh-TW', name: '康考迪婭', version: 0, bundled: true, updatedAt: 1,
      game: { name: 'Concordia', altNames: ['康考迪婭', '和諧羅馬'] },
    }];
    fixtures.systemTemplates = [{ id: 'Built-in-Concordia', name: '康考迪婭', bggId: '124361', columns: [], createdAt: 1 }];
    const { result, rerender } = renderHook(({ query }) => useGameOptionsQuery(query, []), { initialProps: { query: '和諧羅馬' } });
    expect(result.current.gameOptions.map(o => o.templateId)).toEqual(['Built-in-Concordia']);
    rerender({ query: 'Concordia' });
    expect(result.current.gameOptions[0]).toMatchObject({ templateId: 'Built-in-Concordia', bggId: '124361' });
  });

  it('keeps aggregated options stable when its source data has not changed', () => {
    const pinnedIds: string[] = [];
    const { result, rerender } = renderHook(() => useGameOptionsQuery('', pinnedIds));
    const first = result.current.allOptions;

    rerender();

    expect(result.current.allOptions).toBe(first);
  });

  it('shows one searchable option for saved aliases sharing a BGG ID', () => {
    fixtures.savedGames = [
      { id: 'zh', name: '邏輯與知識', bggId: '410238', lastUsed: 5000, usageCount: 2 },
      { id: 'en', name: 'Logic & lore', bggId: '410238', lastUsed: 1000, usageCount: 1 },
    ];
    fixtures.bggGames = [{ id: '410238', name: 'Logic & Lore', altNames: ['邏輯與知識'],
      _searchName: 'Logic & Lore', _altNames: '邏輯與知識', minPlayers: 2, maxPlayers: 2 }];
    const pinnedIds: string[] = [];
    const { result, rerender } = renderHook(({ query }) => useGameOptionsQuery(query, pinnedIds), {
      initialProps: { query: 'Logic & lore' },
    });
    expect(result.current.gameOptions).toHaveLength(1);
    expect(result.current.gameOptions[0]).toMatchObject({ savedGameId: 'zh', bggId: '410238', minPlayers: 2 });
    rerender({ query: '邏輯與知識' });
    expect(result.current.gameOptions).toHaveLength(1);
    expect(result.current.gameOptions[0]).toMatchObject({ savedGameId: 'zh', bggId: '410238' });
  });

  it.each([true, false])('preserves game identity when a matching alias changes its label (has board: %s)', hasBoard => {
    const name = 'Agricola (Revised Edition)';
    if (hasBoard) {
      fixtures.templates = [{ id: 'board-123', name, bggId: '123', columns: [], createdAt: 1 }];
    }
    fixtures.savedGames = [{ id: 'saved-game', name, bggId: '123', lastUsed: 5000, usageCount: 1 }];
    fixtures.bggGames = [{
      id: '123', name, altNames: ['田園大師', '農家樂新版'],
      _searchName: name, _altNames: '田園大師|農家樂新版'
    }];
    const pinnedIds = [hasBoard ? 'board-123' : 'saved-game'];
    const { result, rerender } = renderHook(
      ({ query }) => useGameOptionsQuery(query, pinnedIds),
      { initialProps: { query: '' } }
    );
    const allOptions = result.current.allOptions;
    expect(allOptions).toHaveLength(1);
    const original = allOptions[0];

    rerender({ query: '農家樂新版' });

    expect(result.current.gameOptions).toEqual([{
      ...original,
      cleanName: '農家樂新版',
      displayName: `農家樂新版 (${name})`,
      _searchRanking: { query: '農家樂新版', score: expect.any(Number), recentMatch: true, exactNameMatch: true }
    }]);
    expect(result.current.gameOptions[0]).toMatchObject({
      uid: 'saved-game', savedGameId: 'saved-game', bggId: '123',
      templateId: hasBoard ? 'board-123' : undefined,
      isPinned: true
    });
    expect(result.current.allOptions).toBe(allOptions);
    expect(original.displayName).toBe(name);
    expect(original.cleanName).toBeUndefined();
    expect(original._searchRanking).toBeUndefined();
  });

  it('waits for template and BGG queries before allowing a name-only association', () => {
    fixtures.templates = [{ id: 'board-123', name: 'Shared Name', bggId: '123', columns: [], createdAt: 1 }];
    fixtures.savedGames = [{ id: 'saved-game', name: 'Shared Name', lastUsed: 5000, usageCount: 1 }];
    fixtures.templatesLoaded = false;
    fixtures.bggGames = undefined;
    const { result, rerender } = renderHook(() => useGameOptionsQuery('', []));
    const recent = () => result.current.allOptions.find(option => option.savedGameId === 'saved-game');

    expect(recent()).toMatchObject({ templateId: undefined, ambiguousName: true, nameMatchPending: true });
    fixtures.templatesLoaded = true;
    rerender();
    expect(recent()).toMatchObject({ templateId: undefined, ambiguousName: true, nameMatchPending: true });
    fixtures.bggGames = [{
      id: '456', name: 'Other Name', altNames: ['Shared Name'],
      _searchName: 'Other Name', _altNames: 'Shared Name'
    }];
    rerender();
    expect(recent()).toMatchObject({ templateId: undefined, ambiguousName: true, nameMatchPending: false });
    fixtures.bggGames = [];
    rerender();
    expect(recent()).toMatchObject({ templateId: 'board-123', ambiguousName: false, nameMatchPending: false });
  });

  it('keeps a hidden simple board out of options but includes it in name ambiguity checks', () => {
    fixtures.templates = [{ id: 'visible-board', name: 'Shared Name', bggId: '123', columns: [], createdAt: 1 }];
    fixtures.hiddenTemplateIdentities = [{ id: 'hidden-simple', name: 'Shared Name', bggId: '456' }];
    fixtures.savedGames = [{ id: 'saved-game', name: 'Shared Name', lastUsed: 5000, usageCount: 1 }];

    const { result } = renderHook(() => useGameOptionsQuery('', []));

    expect(result.current.allOptions.find(option => option.savedGameId === 'saved-game')).toMatchObject({
      templateId: undefined, ambiguousName: true
    });
    expect(result.current.allOptions.some(option => option.templateId === 'hidden-simple')).toBe(false);
  });

  it('marks recent literal matches before label decoration and leaves fuzzy-only matches ordinary', () => {
    fixtures.savedGames = [{ id: 'played', name: 'Terraforming Mars', lastUsed: 1000, usageCount: 1 }];
    const pinnedIds: string[] = [];
    const { result, rerender } = renderHook(({ query }) => useGameOptionsQuery(query, pinnedIds), {
      initialProps: { query: '  TERRAFORMING   Mars  ' }
    });
    expect(result.current.gameOptions[0]._searchRanking).toEqual({
      query: 'terraforming mars', score: expect.any(Number), recentMatch: true, exactNameMatch: true
    });
    rerender({ query: 'Terraforming Marss' });
    expect(result.current.gameOptions[0]._searchRanking).toMatchObject({ recentMatch: false, exactNameMatch: false });
    rerender({ query: 'Mars Terraforming' });
    expect(result.current.gameOptions[0]._searchRanking?.recentMatch).toBe(false);
    rerender({ query: ' \t ' });
    expect(result.current.gameOptions).toBe(result.current.allOptions);
    expect(result.current.gameOptions[0]._searchRanking).toBeUndefined();
  });

  it('keeps the recent window global across queries and refreshes it only when play data changes', () => {
    fixtures.savedGames = Array.from({ length: 51 }, (_, index) => ({
      id: `played-${index}`, name: index === 50 ? 'Old Orchard Comets' : `Recent Lagoon ${index}`,
      lastUsed: 1000 - index, usageCount: 1
    }));
    const pinnedIds: string[] = [];
    const { result, rerender } = renderHook(({ query }) => useGameOptionsQuery(query, pinnedIds), {
      initialProps: { query: 'Old Orchard Comets' }
    });
    expect(result.current.gameOptions[0]._searchRanking?.recentMatch).toBe(false);
    fixtures.savedGames = fixtures.savedGames.map(game => game.id === 'played-50' ? { ...game, lastUsed: 2000 } : game);
    rerender({ query: 'Old Orchard Comets' });
    expect(result.current.gameOptions[0]._searchRanking?.recentMatch).toBe(true);
  });

  it.each([
    { leaders: ['Telestrations', 'Tend', 'Terminus'], expectedPrefix: ['Sky Team', 'Telestrations'] },
    { leaders: ['Telestrations', 'Terraforming Mars'], expectedPrefix: ['Telestrations', 'Terraforming Mars', 'Sky Team'] },
    { leaders: ['Telestrations'], expectedPrefix: ['Telestrations', 'Sky Team'] }
  ])('ranks the real English te matches behind the protected prefix: $leaders', ({ leaders, expectedPrefix }) => {
    fixtures.savedGames = [{ id: 'played-sky', name: 'Sky Team', bggId: 'sky', lastUsed: 1000, usageCount: 1 }];
    fixtures.bggGames = [...leaders, 'Bites', 'Sky Team'].map((name, index) => ({
      id: name === 'Sky Team' ? 'sky' : `catalog-${index}`, name, altNames: [], _searchName: name, _altNames: ''
    }));
    const { result } = renderHook(() => useGameOptionsQuery('te', []));
    const results = getSearchResults(result.current.gameOptions, 'te');
    expect(results.slice(0, expectedPrefix.length).map(option => option.displayName)).toEqual(expectedPrefix);
    expect(results.find(option => option.uid === 'played-sky')).toMatchObject({ savedGameId: 'played-sky', bggId: 'sky' });
  });
});
