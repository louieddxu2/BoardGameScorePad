import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db';
import { setCloudDataEnabled } from '../cloud-data/cloudDataPreference';
import { gameCatalogImportService } from '../game-catalog/services/gameCatalogImportService';
import { writeCatalogToDictionary } from './catalogDictionary';
import { syncCatalog } from './catalogSync';
import { toStoredGameEntry } from './gameCatalog';
import type { GameCatalogEntry } from './types';

const game = (bggId: string, name: string | null, altNames: string[] = [], rest: Partial<GameCatalogEntry> = {}): GameCatalogEntry =>
  ({ bggId, name, altNames, rules: [], boards: [], ...rest });

describe('catalog names in the BGG dictionary', () => {
  beforeEach(async () => { await Promise.all(db.tables.map((table) => table.clear())); });
  afterEach(() => { setCloudDataEnabled(false); vi.restoreAllMocks(); });

  it('adds games the dictionary lacks, marking expansions', async () => {
    await writeCatalogToDictionary([
      game('330038', 'Llamaland', ['羊駝山谷']),
      game('9', 'Some Expansion', [], { rules: [{ gameId: 'x', entityKind: 'expansion', ruleGameId: 'base' }] }),
      game('10', null, ['沒有英文名']),
    ]);
    expect(await db.bggGames.get('330038')).toMatchObject({ name: 'Llamaland', altNames: ['羊駝山谷'], updatedAt: 0 });
    expect((await db.bggGames.get('330038'))?.isExpansion).toBeUndefined();
    expect((await db.bggGames.get('9'))?.isExpansion).toBe(true);
    expect(await db.bggGames.get('10')).toBeUndefined();
  });

  it('only adds missing names to a game the user imported', async () => {
    await db.bggGames.put({ id: '1', name: 'Mine', altNames: ['我的'], minPlayers: 2, updatedAt: 5 });
    await writeCatalogToDictionary([game('1', 'Official', ['我的', '別名'])]);
    expect(await db.bggGames.get('1')).toMatchObject({ name: 'Mine', altNames: ['我的', 'Official', '別名'], minPlayers: 2, updatedAt: 5 });
  });

  it('puts the English name in place of a name a play left, which stays as an alias', async () => {
    await db.bggGames.bulkPut([{ id: '330038', name: '羊駝山谷', altNames: ['草泥馬'], updatedAt: 5 }, { id: '10', name: '沒有英文名', updatedAt: 5 }]);
    await writeCatalogToDictionary([game('330038', 'Llamaland', ['羊駝山谷']), game('10', null, ['別名'])]);
    expect(await db.bggGames.get('330038')).toMatchObject({ name: 'Llamaland', altNames: ['羊駝山谷', '草泥馬'], updatedAt: 5 });
    expect(await db.bggGames.get('10')).toMatchObject({ name: '沒有英文名', altNames: ['別名'] });
    // The player's own names remain when the catalog changes its own.
    await writeCatalogToDictionary([game('330038', 'Llama Land')]);
    expect(await db.bggGames.get('330038')).toMatchObject({ name: 'Llama Land', altNames: ['羊駝山谷', '草泥馬'] });
  });

  it('leaves out a name several games share, in the catalog or in imported data', async () => {
    await db.bggGames.put({ id: '99', name: 'Imported', altNames: ['共用'], updatedAt: 5 });
    await writeCatalogToDictionary([game('31260', 'Agricola', ['農家樂', '共用']), game('200680', 'Agricola (Revised)', ['農家樂', '新版'])]);
    expect((await db.bggGames.get('31260'))?.altNames).toEqual([]);
    expect((await db.bggGames.get('200680'))?.altNames).toEqual(['新版']);
    expect((await db.bggGames.get('99'))?.altNames).toEqual(['共用']);
  });

  it('takes back only the names it added when the catalog drops them', async () => {
    await db.bggGames.put({ id: '1', name: 'Mine', altNames: ['我的'], updatedAt: 5 });
    await writeCatalogToDictionary([game('1', 'Mine', ['我的', '寫錯']), game('2', 'Old Name', ['二'])]);
    await writeCatalogToDictionary([game('1', 'Mine', ['改正']), game('2', 'New Name', ['二'])]);
    expect((await db.bggGames.get('1'))?.altNames).toEqual(['我的', '改正']);
    expect(await db.bggGames.get('2')).toMatchObject({ name: 'New Name', altNames: ['二'] });
  });

  it('writes nothing when the catalog is unchanged', async () => {
    const catalog = [game('1', 'One', ['一']), game('2', 'Two')];
    await writeCatalogToDictionary(catalog);
    const put = vi.spyOn(db.bggGames, 'bulkPut');
    await writeCatalogToDictionary(catalog);
    expect(put).not.toHaveBeenCalled();
  });

  it('writes a catalog downloaded earlier once, without the network', async () => {
    setCloudDataEnabled(true);
    const fetch = vi.spyOn(globalThis, 'fetch');
    await db.gameCatalog.put(toStoredGameEntry(game('330038', 'Llamaland', ['羊駝山谷'])));
    await db.catalogSync.put({ kind: 'games', generation: 15, throughVersion: 15, snapshotAt: 1, checkedAt: Date.now() });
    expect(await syncCatalog('games')).toMatchObject({ ran: 'none', state: { dictionaryGeneration: 15 } });
    expect((await db.bggGames.get('330038'))?.name).toBe('Llamaland');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not guess a BGG ID when an import finds two games by the same name', async () => {
    await writeCatalogToDictionary([game('1', 'Shipyard'), game('2', 'Shipyard'), game('330038', 'Llamaland', ['羊駝山谷'])]);
    await db.templates.bulkPut([{ id: 'a', name: 'Shipyard', columns: [], createdAt: 1 }, { id: 'b', name: '羊駝山谷', columns: [], createdAt: 1 }]);
    await gameCatalogImportService.propagateBggIds();
    expect((await db.templates.get('a'))?.bggId).toBeUndefined();
    expect((await db.templates.get('b'))?.bggId).toBe('330038');
  });
});
