/**
 * Writes the synced game catalog's names into the local BGG dictionary (db.bggGames), so
 * features that look a game up by BGG ID or name find every game the cloud knows.
 *
 * A game already in the dictionary keeps its data, name and aliases, and only gains the
 * missing ones. Whether an alias is right cannot be known here, but two things can:
 * - Several games use it. BGG IDs are filled in by alias, so a shared one is left out.
 * - The catalog added it (`catalogNames`) and no longer lists it, so it is taken back.
 */
import { db } from '../../db';
import type { BggGame } from '../../types';
import { catalogEnglishName, distinctNames, isSearchableCatalogGame } from './officialGameInfo';
import type { GameCatalogEntry } from './types';

const nameKey = (name: string) => name.trim().toLowerCase();

const allNames = (entry: GameCatalogEntry): string[] => distinctNames([
  catalogEnglishName(entry), ...(entry.altNames ?? []), ...(entry.boards ?? []).flatMap((board) => [board.enName, board.name]),
]);

/** Which games use each name, in the catalog and in the dictionary's own data. */
const findNameOwners = async (entries: GameCatalogEntry[], names: string[][]): Promise<Map<string, Set<string>>> => {
  const owners = new Map<string, Set<string>>();
  const addOwner = (name: string, bggId: string) => {
    const key = nameKey(name);
    owners.set(key, (owners.get(key) ?? new Set()).add(bggId));
  };
  entries.forEach((entry, index) => names[index].forEach((name) => addOwner(name, entry.bggId)));
  const wanted = [...new Set(names.flat())];
  const known = [
    ...await db.bggGames.where('name').anyOf(wanted).toArray(),
    ...await db.bggGames.where('altNames').anyOf(wanted).distinct().toArray(),
  ];
  for (const game of known) {
    const fromCatalog = new Set((game.catalogNames ?? []).map(nameKey));
    [game.name, ...(game.altNames ?? [])].filter((name) => !fromCatalog.has(nameKey(name))).forEach((name) => addOwner(name, game.id));
  }
  return owners;
};

/** The dictionary row for a catalog game, or undefined when nothing changes. */
const updatedRow = (existing: BggGame | undefined, entry: GameCatalogEntry, names: string[]): BggGame | undefined => {
  const fromCatalog = new Set((existing?.catalogNames ?? []).map(nameKey));
  // A row whose own name came from the catalog holds nothing else and follows the catalog.
  const own = existing && !fromCatalog.has(nameKey(existing.name)) ? existing : undefined;
  const name = own?.name ?? catalogEnglishName(entry);
  if (!name) return undefined;
  const ownAliases = (existing?.altNames ?? []).filter((alias) => !fromCatalog.has(nameKey(alias)));
  const ownKeys = new Set([...(own ? [own.name] : []), ...ownAliases].map(nameKey));
  const catalogNames = distinctNames([...(own ? [] : [name]), ...names]).filter((item) => !ownKeys.has(nameKey(item)));
  const altNames = distinctNames([name, ...ownAliases, ...catalogNames]).slice(1);
  const same = existing && existing.name === name && existing.altNames?.join('\n') === altNames.join('\n')
    && existing.catalogNames?.join('\n') === catalogNames.join('\n');
  if (same || (own && !catalogNames.length && !fromCatalog.size)) return undefined;
  // updatedAt 0: any import or backup of this game is newer than a row the catalog made.
  const base = existing ?? { id: entry.bggId, updatedAt: 0, ...(isSearchableCatalogGame(entry) ? {} : { isExpansion: true }) };
  return { ...base, name, altNames, catalogNames };
};

/** Bring the dictionary up to date with the catalog; only rows that change are written. */
export const writeCatalogToDictionary = (entries: GameCatalogEntry[]): Promise<void> =>
  db.transaction('rw', db.bggGames, async () => {
    const names = entries.map(allNames);
    const owners = await findNameOwners(entries, names);
    const existing = await db.bggGames.bulkGet(entries.map((entry) => entry.bggId));
    const changes = entries.flatMap((entry, index) =>
      updatedRow(existing[index], entry, names[index].filter((name) => owners.get(nameKey(name))?.size === 1)) ?? []);
    if (changes.length) await db.bggGames.bulkPut(changes);
  });
