import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../../db';
import type { GameSession, GameTemplate } from '../../types';
import { getOfficialTemplateAtVersion } from '../official-boards/officialBoards';
import { createLocalScoreStateSyncAdapter, createMultiplayerLocalStore } from './multiplayerLocalStore';
import { readSyncItemPayload } from './scoreStateSyncAdapter';
import { persistMultiplayerBootstrap, releaseMultiplayerRoomOwnership } from './multiplayerPersistence';
import { MULTIPLAYER_PROTOCOL_VERSION } from './protocol';

// Only the browser storage backend is simulated; Dexie transactions are real.
vi.mock('../../db', async () => {
  const { default: Dexie } = await import('dexie');
  const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
  const database = new Dexie('official-room-board', { indexedDB, IDBKeyRange });
  database.version(1).stores({
    templates: 'id', builtins: 'id', officialVersions: '[id+version], id',
    sessions: 'id, templateId, status', multiplayerRooms: 'roomId, sessionId, templateId',
    multiplayerOutbox: 'id, roomId', multiplayerPatchReceipts: 'id, roomId', multiplayerSequences: 'id',
    multiplayerParticipantBindings: 'id, roomId',
  });
  return { db: database };
});

beforeEach(async () => { await db.open(); });
afterEach(async () => { await db.delete(); });

const installed: GameTemplate = {
  id: 'Built-in-X', name: 'X', createdAt: 1, updatedAt: 10, officialVersion: 2,
  columns: [{ id: 'a', name: 'A', formula: 'a1', inputType: 'keypad' as const, isScoring: true }],
};
const join = (template: GameTemplate) => {
  const session: GameSession = {
    id: 'play', name: 'X', templateId: template.id, startTime: 1, status: 'active', players: [], officialVersion: template.officialVersion,
  };
  return persistMultiplayerBootstrap({ type: 'room:bootstrap', roomId: 'room', package: {
    version: MULTIPLAYER_PROTOCOL_VERSION, room: { roomId: 'room', hostDeviceId: 'host', createdAt: 1 },
    template, session, revision: 1, exportedAt: 1,
  } }, createMultiplayerLocalStore());
};

it.each([
  { pinned: 0, installedVersion: 2 },
  { pinned: 1, installedVersion: 2 },
  { pinned: 2, installedVersion: 0 },
  { pinned: 2, installedVersion: null },
])('shares the board pinned to the game (version $pinned) with installed version $installedVersion', async ({ pinned, installedVersion }) => {
  const original = { ...installed, officialVersion: pinned || undefined, columns: [
    { ...installed.columns[0], id: 'original-truck' },
  ] };
  if (installedVersion !== null) await db.builtins.put({ ...installed, officialVersion: installedVersion });
  await db.officialVersions.put({ id: original.id, version: pinned, template: original });
  await db.sessions.put({
    id: 'play', name: 'X', templateId: installed.id, officialVersion: pinned,
    startTime: 1, status: 'active', players: [],
  });
  await db.multiplayerRooms.put({
    roomId: 'room', sessionId: 'play', templateId: installed.id, hostDeviceId: 'host',
    role: 'host', revision: 2, createdAt: 1, updatedAt: 2,
  });
  const adapter = createLocalScoreStateSyncAdapter('room', 'host');
  const item = await adapter.getItem('play');
  expect(item).not.toBeNull();
  const payload = JSON.parse(await readSyncItemPayload(item!.payload));
  expect(payload.template.columns).toEqual(original.columns);
  expect(payload.template.officialVersion ?? 0).toBe(pinned);
  expect(payload.session.officialVersion).toBe(pinned);
  expect((await db.builtins.get(installed.id))?.officialVersion).toBe(installedVersion ?? undefined);
});

it('uses the installed official board when the host has the same version, even if it was installed at another time', async () => {
  await db.builtins.put(installed);
  const result = await join({ ...installed, updatedAt: 99 });
  expect(result?.decision.action).toBe('reuse-local');
  expect(await db.templates.count()).toBe(0);
  expect(await db.officialVersions.count()).toBe(0);
});

it('keeps another official version only as the version this game uses, without a personal copy or a new installed board', async () => {
  await db.builtins.put(installed);
  const newer = { ...installed, officialVersion: 3, updatedAt: 20, columns: [...installed.columns, { id: 'b', name: 'B', formula: 'a1', inputType: 'keypad' as const, isScoring: true }] };
  const result = await join(newer);
  expect(result?.templateForSession.columns).toHaveLength(2);
  expect(await db.templates.count()).toBe(0);
  expect((await db.builtins.get(installed.id))?.officialVersion).toBe(2);
  expect((await db.sessions.get('play'))?.officialVersion).toBe(3);
  // Resuming this game finds the host's version.
  expect((await getOfficialTemplateAtVersion(installed.id, 3))?.columns).toHaveLength(2);

  // Returning the finished room to this device writes no personal copy either.
  await releaseMultiplayerRoomOwnership({
    store: createMultiplayerLocalStore(), roomId: 'room', session: (await db.sessions.get('play'))!, template: newer, completedAt: 5,
  });
  expect(await db.templates.count()).toBe(0);
});
