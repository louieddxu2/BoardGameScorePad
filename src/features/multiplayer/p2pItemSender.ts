import type { P2PDataConnection } from './p2pHandshakeSync';
import type { SyncItem } from './scoreStateSyncAdapter';

export function createItemSender(
  connections: Set<P2PDataConnection>,
  send: (connection: P2PDataConnection, message: unknown) => boolean,
  chunkSize: number,
  isStopping: () => boolean,
) {
  const itemSendQueues = new Map<P2PDataConnection, Promise<void>>();
  const transferItem = async (connection: P2PDataConnection, item: SyncItem): Promise<boolean> => {
    if (isStopping() || !connections.has(connection) || !connection.open) return false;
    const buffer = await item.payload.arrayBuffer();
    const total = Math.max(1, Math.ceil(buffer.byteLength / chunkSize));
    if (!send(connection, {
      type: 'ITEM_START',
      itemId: item.id,
      totalChunks: total,
      metadata: { id: item.id, version: item.version, meta: item.meta ?? {} },
    })) return false;

    for (let index = 0; index < total; index += 1) {
      const sent = send(connection, {
        type: 'ITEM_CHUNK',
        itemId: item.id,
        index,
        chunk: buffer.slice(index * chunkSize, Math.min(buffer.byteLength, (index + 1) * chunkSize)),
      });
      if (!sent) return false;
      if (index % 5 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
    }
    return true;
  };

  const sendItem = (connection: P2PDataConnection, item: SyncItem): Promise<boolean> => {
    if (isStopping() || !connections.has(connection)) return Promise.resolve(false);
    // Initial/reconnect handshakes and automatic publishing share the same item
    // ID. Never interleave their chunks on a peer; score messages stay immediate.
    const task = (itemSendQueues.get(connection) ?? Promise.resolve()).then(() => transferItem(connection, item));
    const idle = task.then(() => undefined, () => undefined);
    itemSendQueues.set(connection, idle);
    void idle.then(() => { if (itemSendQueues.get(connection) === idle) itemSendQueues.delete(connection); });
    return task;
  };

  return { itemSendQueues, sendItem };
}
