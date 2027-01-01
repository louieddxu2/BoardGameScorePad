import { liveQuery } from 'dexie';
import type { MultiplayerRoomRuntimeStore } from './multiplayerRoomRuntime';
import { db } from '../../db';
import { putHistoryRecord } from '../../services/historySnapshots';
import { GameSession, GameTemplate, HistoryRecord, MultiplayerRoomRecord } from '../../types';
import {
  MultiplayerBootstrapRecords,
  MultiplayerCompletionReleaseStore,
  MultiplayerHistoryStore,
  PersistedBootstrapImport,
  MULTIPLAYER_COMPLETION_RELAY_TTL_MS,
  persistMultiplayerBootstrap,
} from './multiplayerPersistence';
import type { SessionCompletedMessage } from './protocol';
import { createScoreStateSyncAdapter } from './scoreStateSyncAdapter';
import { generateId } from '../../utils/idGenerator';
import { archiveOfficialVersion, getOfficialTemplateAtVersion, isOfficialTemplateId, localOfficialVersion } from '../official-boards/officialBoards';

/** Tables a room template write touches: official boards go to their versions, others to personal boards. */
const templateTables = (template: GameTemplate) =>
  isOfficialTemplateId(template.id) ? [db.builtins, db.officialVersions] : [db.templates];

/**
 * Stores the board a room plays with. An official board is never saved as a personal board:
 * the installed version is used as it is, and another version is kept only as the version this
 * game is pinned to, so the library and the installed official board stay unchanged.
 */
const writeRoomTemplate = async (template: GameTemplate) => {
  if (!isOfficialTemplateId(template.id)) {
    await db.templates.put(template);
    return;
  }
  const installed = await db.builtins.get(template.id);
  if (localOfficialVersion(installed) !== localOfficialVersion(template)) await archiveOfficialVersion(template);
};

const multiplayerRoomCleanupTables = [
  db.multiplayerRooms,
  db.multiplayerOutbox,
  db.multiplayerParticipantBindings,
  db.multiplayerPatchReceipts,
  db.multiplayerSequences,
];

const purgeMultiplayerRoomData = async (roomId: string): Promise<void> => {
  await db.multiplayerRooms.delete(roomId);
  await db.multiplayerOutbox.where('roomId').equals(roomId).delete();
  await db.multiplayerParticipantBindings.where('roomId').equals(roomId).delete();
  await db.multiplayerPatchReceipts.where('roomId').equals(roomId).delete();
  await db.multiplayerSequences.where('id').startsWith(`${roomId}:`).delete();
  await db.multiplayerSequences.where('id').equals(roomId).delete();
};

/** Replace the complete row by primary key, without adding an upsert or table scan. */
const replaceExistingSession = async (session: GameSession, shouldPersist?: () => boolean) => {
  let replaced = false;
  const count = await db.sessions.where('id').equals(session.id).modify(function (this: { value: GameSession }) {
    if (shouldPersist?.() === false) return false;
    this.value = session;
    replaced = true;
  });
  // Dexie 3 returns matched keys even when a modify callback returns false.
  return replaced ? count : 0;
};

type MultiplayerLocalStore = MultiplayerRoomRuntimeStore & MultiplayerHistoryStore & MultiplayerCompletionReleaseStore & {
  getRoom(roomId: string): Promise<MultiplayerRoomRecord | undefined>;
  getRoomBySessionId(sessionId: string): Promise<MultiplayerRoomRecord | undefined>;
  getSession(sessionId: string): Promise<GameSession | undefined>;
  purgeRoomData(roomId: string): Promise<void>;
  purgeOwnedRoomData(roomId: string, shouldPurge: () => boolean): Promise<void>;
  deleteRoom(roomId: string): Promise<void>;
};

type HostScope = { roomId: string; generation: string; previous?: MultiplayerRoomRecord };

/** The claim and the revision check share the bootstrap transaction. Every
 * subsequent host write checks that exact claim in its own write transaction.
 * Notifications are only for tearing down the UI and transports promptly. */
export const createMultiplayerLocalStore = (localOwnerId = generateId(), host?: HostScope): MultiplayerLocalStore => {
  const ownsHostRoom = async () => !host ||
    (await db.multiplayerRooms.get(host.roomId))?.localHostGeneration === host.generation;
  return {
    forHost: (roomId, previous) => createMultiplayerLocalStore(localOwnerId, { roomId, previous, generation: generateId() }),
    ...(host && {
      ownsHostRoom,
      watchHost(onMoved: () => void) {
        const subscription = liveQuery(ownsHostRoom).subscribe(current => { if (!current) onMoved(); });
        const verify = () => { void ownsHostRoom().then(current => { if (!current) onMoved(); }); };
        window.addEventListener('pageshow', verify);
        window.addEventListener('focus', verify);
        document.addEventListener('visibilitychange', verify);
        return () => {
          subscription.unsubscribe();
          window.removeEventListener('pageshow', verify);
          window.removeEventListener('focus', verify);
          document.removeEventListener('visibilitychange', verify);
        };
      },
    }),
    async getTemplate(id: string): Promise<GameTemplate | undefined> {
      return (await db.templates.get(id)) ?? await db.builtins.get(id);
    },
    putTemplate(template: GameTemplate) {
      return db.transaction('rw', [...templateTables(template), db.multiplayerRooms], async () => {
        if (await ownsHostRoom()) await writeRoomTemplate(template);
      });
    },
    putSession(session: GameSession) {
      return db.sessions.put(session);
    },
    putRoom(room: MultiplayerRoomRecord) {
      return db.multiplayerRooms.put({ ...room, localOwnerId });
    },
    persistBootstrap({ template, session, room, requireExistingSession, shouldPersist }: MultiplayerBootstrapRecords) {
      const tables = template
        ? [...templateTables(template), db.sessions, db.multiplayerRooms]
        : [db.sessions, db.multiplayerRooms];
      return db.transaction('rw', tables, async () => {
        if (shouldPersist?.() === false) return false;
        const current = await db.multiplayerRooms.get(room.roomId);
        if (host) {
          if (room.status === 'completed') {
            if (!await ownsHostRoom()) return false;
          } else if (host.previous) {
            if (current?.role !== 'host' || current.status === 'completed' || current.sessionId !== session.id ||
                current.localHostGeneration !== host.previous.localHostGeneration) return false;
            if (current.revision !== room.revision) throw new Error('host_snapshot_changed');
          } else if (current) return false;
        } else if (current?.localHostGeneration) return false;
        if (requireExistingSession) {
          if (!await replaceExistingSession(session, shouldPersist)) return false;
        } else {
          await db.sessions.put(session);
        }
        if (template) await writeRoomTemplate(template);
        await db.multiplayerRooms.put({ ...room, localOwnerId, ...(host && { localHostGeneration: host.generation }) });
        return true;
      });
    },
    getRoom(roomId: string) {
      return db.multiplayerRooms.get(roomId);
    },
    getRoomBySessionId(sessionId: string) {
      return db.multiplayerRooms.where('sessionId').equals(sessionId).first();
    },
    getSession(sessionId: string) {
      return db.sessions.get(sessionId);
    },
    updateRoomRevision(roomId: string, revision: number, updatedAt: number) {
      return db.multiplayerRooms.update(roomId, { revision, updatedAt });
    },
    persistSnapshot({ session, roomId, revision, updatedAt, shouldPersist, template }) {
      const tables = [db.sessions, db.multiplayerRooms, ...(template ? templateTables(template) : [])];
      return db.transaction('rw', tables, async () => {
        if (!await ownsHostRoom()) return false;
        // A snapshot updates an existing owner, unlike first-join bootstrap.
        // Replace the whole row atomically, but never upsert a deleted session.
        const count = await replaceExistingSession(session, shouldPersist);
        if (count === 0) return false;
        if (template) await writeRoomTemplate(template);
        await db.multiplayerRooms.update(roomId, { templateId: session.templateId, revision, updatedAt });
        return true;
      });
    },
    persistAcceptedSnapshot({ session, roomId, revision, updatedAt, receipt, sequence }) {
      return db.transaction('rw', [db.sessions, db.multiplayerRooms, db.multiplayerPatchReceipts, db.multiplayerSequences], async () => {
        if (!await ownsHostRoom()) return false;
        const count = await replaceExistingSession(session);
        if (count === 0) return false;
        await db.multiplayerRooms.update(roomId, { templateId: session.templateId, revision, updatedAt });
        await db.multiplayerSequences.put(sequence);
        await db.multiplayerPatchReceipts.put(receipt);
        return true;
      });
    },
    putHistory(record: HistoryRecord) {
      return putHistoryRecord(record);
    },
    deleteSession(sessionId: string) {
      // Multiplayer completion already owns and closes its runtime before this
      // transactional cleanup; external deletion paths use sessionDeletionEvents.
      return db.sessions.delete(sessionId);
    },
    async releaseRoomOwnership({ roomId, session, template, shouldPersist }: { roomId: string; session: GameSession; template?: GameTemplate; shouldPersist?: () => boolean }): Promise<boolean> {
      const tables = [db.sessions, ...multiplayerRoomCleanupTables, ...(template ? templateTables(template) : [])];
      return db.transaction('rw', tables, async () => {
        if (shouldPersist?.() === false) return false;
        const count = await replaceExistingSession(session, shouldPersist);
        if (shouldPersist?.() === false) return false;
        if (count > 0 && template) await writeRoomTemplate(template);
        await purgeMultiplayerRoomData(roomId);
        return count > 0;
      });
    },
    async purgeRoomData(roomId: string): Promise<void> {
      await db.transaction('rw', multiplayerRoomCleanupTables, () => purgeMultiplayerRoomData(roomId));
    },
    async purgeOwnedRoomData(roomId, shouldPurge): Promise<void> {
      await db.transaction('rw', [db.sessions, ...multiplayerRoomCleanupTables], async () => {
        const room = await db.multiplayerRooms.get(roomId);
        // Compare and delete atomically: an old page cannot purge a new join.
        // Unclaimed legacy rooms and other pages' rooms stay protected while
        // their session exists. Deleted sessions leave only safe-to-purge orphans.
        if (room && room.localOwnerId !== localOwnerId && await db.sessions.get(room.sessionId)) return;
        if (!shouldPurge()) return;
        await purgeMultiplayerRoomData(roomId);
      });
    },
    deleteRoom(roomId: string): Promise<void> {
      return this.purgeRoomData(roomId);
    },
  };
};

export const multiplayerLocalStore = createMultiplayerLocalStore();

/**
 * Removes stored rooms whose game no longer exists, left by older versions or by a page that
 * closed between deleting a game and cleaning up its room. A completed host room is kept while
 * it may still be relaying the final result. Returns how many rooms were removed.
 */
export const purgeOrphanMultiplayerRooms = async (now = Date.now()): Promise<number> => {
  return db.transaction('rw', [db.sessions, ...multiplayerRoomCleanupTables], async () => {
    let removed = 0;
    for (const room of await db.multiplayerRooms.toArray()) {
      const isRelaying = room.status === 'completed'
        && now - (room.completedAt ?? room.updatedAt) < MULTIPLAYER_COMPLETION_RELAY_TTL_MS;
      if (isRelaying || await db.sessions.get(room.sessionId)) continue;
      await purgeMultiplayerRoomData(room.roomId);
      removed++;
    }
    return removed;
  });
};

export const createLocalScoreStateSyncAdapter = (roomId: string, role: 'host' | 'player', options?: {
  applyRemoteBootstrap?: (message: Parameters<typeof persistMultiplayerBootstrap>[0]) => boolean | Promise<boolean>;
  onRemoteBootstrap?: (
    message: Parameters<typeof persistMultiplayerBootstrap>[0],
    persisted: PersistedBootstrapImport,
  ) => void | Promise<void>;
  onRemoteCompletion?: (message: SessionCompletedMessage) => void | Promise<void>;
}) => {
  let bootstrapQueue = Promise.resolve();
  return createScoreStateSyncAdapter({
    roomId,
    role,
    store: {
      getRoom: (id) => db.multiplayerRooms.get(id),
      getSession: (id) => db.sessions.get(id),
      getTemplate: async (id, version) => isOfficialTemplateId(id) && version !== undefined
        ? (await getOfficialTemplateAtVersion(id, version)) ?? undefined
        : multiplayerLocalStore.getTemplate(id),
      applyRemoteBootstrap(message, isActive) {
        const task = bootstrapQueue.then(async () => {
          if (!isActive()) return;
          // Finish the first join before processing another template. Once joined,
          // the runtime serializes imports with score/ACK writes itself.
          if (await options?.applyRemoteBootstrap?.(message)) return;
          if (!isActive()) return;
          const persisted = await persistMultiplayerBootstrap(message, multiplayerLocalStore, 'player', isActive);
          if (persisted && isActive()) await options?.onRemoteBootstrap?.(message, persisted);
        });
        bootstrapQueue = task.catch(() => undefined);
        return task;
      },
    },
    onRemoteCompletion: options?.onRemoteCompletion,
  });
};
