import { participantBindingKey, saveParticipantBinding, type MultiplayerParticipantBindingStore } from './multiplayerParticipantBinding';
import type { ScoreValuePatchMessage, TotalAdjustmentPatchMessage } from './protocol';

type Input = ScoreValuePatchMessage | TotalAdjustmentPatchMessage;

/** A selection belongs to the device. Permission to send belongs to one connection. */
export function createPlayerClaims(options: {
  roomId: string;
  sessionId: string;
  deviceId: string;
  store: MultiplayerParticipantBindingStore;
  now: () => number;
  send: (message: unknown) => boolean;
  active: () => boolean;
}) {
  const { roomId, sessionId, deviceId, store } = options;
  const key = participantBindingKey(roomId, deviceId);
  let desired: string[] | undefined;
  let generation = 0;
  let ready = false;
  let saving = Promise.resolve();
  const sent = new Set<string>();
  const retried = new Set<string>();

  const invalidate = () => {
    generation++;
    ready = false;
  };
  const request = () => options.send({
    type: 'room:set-player-claims', roomId, sessionId, deviceId, playerIds: desired,
  });

  function select(ids: string[]) {
    if (!options.active()) return false;
    const playerIds = [...new Set(ids)];
    desired = playerIds;
    invalidate();
    // Keep intent independently of the reply, including removal of the last
    // player. Serialize rapid selections so a slow write cannot undo a new one.
    saving = saving.then(async () => {
      if (!playerIds.length) await store.delete(key);
      else await saveParticipantBinding({ store, roomId, sessionId, deviceId, playerIds, now: options.now });
    }).catch(error => console.warn('[multiplayer] Failed to save player selection', error));
    request();
    return true;
  }

  function disconnect() {
    invalidate();
    sent.clear();
    retried.clear();
  }

  return {
    get generation() { return generation; },
    select,
    add: (id: string) => select([...(desired ?? []), id]),
    disconnect,
    whenSaved: () => saving,
    async restore(selection?: string[]) {
      disconnect();
      const current = generation;
      if (selection) desired = [...selection];
      if (!desired) {
        const binding = await store.get(key);
        if (!options.active() || current !== generation || binding?.sessionId !== sessionId) return false;
        desired = binding.playerIds ?? (binding.playerId ? [binding.playerId] : []);
      }
      if (!options.active() || !desired.length) return false;
      request();
      return true;
    },
    confirm(ids: string[], current: number) {
      const expected = desired;
      if (!options.active() || generation !== current || !expected || ready ||
          ids.length !== expected.length || !ids.every((id, index) => id === expected[index])) return false;
      ready = true;
      return true;
    },
    sendInput(message: Input) {
      const actor = message.type === 'score:valuePatch' ? message.patch.actor : message.actor;
      if (!ready || actor.role !== 'player' || !desired?.includes(actor.playerId) || sent.has(message.opId)) return;
      if (options.send(message)) sent.add(message.opId);
    },
    notClaimed(opId: string, current: number) {
      // Count every rejected operation in a burst, even if the first one
      // has already requested a new claim. A second refusal stays parked
      // until reconnect so other inputs cannot trigger an unbounded replay.
      if (retried.has(opId) || !sent.delete(opId)) return;
      retried.add(opId);
      if (current !== generation || !ready) return;
      invalidate();
      request();
    },
    settle(ids: string[]) {
      for (const id of ids) {
        sent.delete(id);
        retried.delete(id);
      }
    },
  };
}
