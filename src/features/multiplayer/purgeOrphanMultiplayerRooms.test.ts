import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../db';
import { purgeOrphanMultiplayerRooms } from './multiplayerLocalStore';
import { MULTIPLAYER_COMPLETION_RELAY_TTL_MS } from './multiplayerPersistence';

vi.mock('../../db', async () => {
  const { default: Dexie } = await import('dexie');
  const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
  Dexie.dependencies.indexedDB = indexedDB;
  Dexie.dependencies.IDBKeyRange = IDBKeyRange;
  // Use the production schema against in-memory IndexedDB, never the user's DB.
  const { ScorePadDatabase } = await vi.importActual<typeof import('../../db')>('../../db');
  return { db: new ScorePadDatabase() };
});

const room = (roomId: string, sessionId: string, extra: Record<string, unknown> = {}) => ({
  roomId, sessionId, templateId: 't', hostDeviceId: 'd', role: 'host' as const,
  status: 'active' as const, revision: 1, createdAt: 1, updatedAt: 1, ...extra,
});

describe('purgeOrphanMultiplayerRooms', () => {
  beforeEach(async () => {
    await Promise.all([db.sessions.clear(), db.multiplayerRooms.clear(), db.multiplayerOutbox.clear(),
      db.multiplayerParticipantBindings.clear(), db.multiplayerPatchReceipts.clear(), db.multiplayerSequences.clear()]);
  });

  it('removes rooms whose game is gone, with their room data, and keeps rooms of existing games', async () => {
    await db.sessions.put({ id: 'kept', templateId: 't', name: 'Kept', startTime: 1, status: 'active', players: [] });
    await db.multiplayerRooms.bulkPut([room('live', 'kept'), room('orphan', 'gone')]);
    await db.multiplayerOutbox.put({ id: 'o1', roomId: 'orphan', sessionId: 'gone' } as any);
    await db.multiplayerSequences.bulkPut([{ id: 'orphan' }, { id: 'orphan:peer' }, { id: 'live:peer' }] as any);

    expect(await purgeOrphanMultiplayerRooms()).toBe(1);

    expect(await db.multiplayerRooms.toCollection().primaryKeys()).toEqual(['live']);
    expect(await db.multiplayerOutbox.count()).toBe(0);
    expect(await db.multiplayerSequences.toCollection().primaryKeys()).toEqual(['live:peer']);
  });

  it('keeps a completed host room while it may still relay the final result', async () => {
    const now = 10 * MULTIPLAYER_COMPLETION_RELAY_TTL_MS;
    await db.multiplayerRooms.bulkPut([
      room('relaying', 'gone-1', { status: 'completed', completedAt: now - 1000 }),
      room('expired', 'gone-2', { status: 'completed', completedAt: now - MULTIPLAYER_COMPLETION_RELAY_TTL_MS }),
    ]);

    expect(await purgeOrphanMultiplayerRooms(now)).toBe(1);
    expect(await db.multiplayerRooms.toCollection().primaryKeys()).toEqual(['relaying']);
  });
});
