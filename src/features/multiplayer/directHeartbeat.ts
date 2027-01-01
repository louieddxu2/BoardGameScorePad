import type { P2PDataConnection } from './p2pHandshakeSync';

// Timer bounds apply while JS runs. After a suspended page resumes, give the
// remote page time to answer a fresh probe instead of expiring a frozen timer.
const INTERVAL = 15_000;
const RESPONSE_TIMEOUT = 30_000;
const WAKE_GRACE = 5_000;

export function createDirectHeartbeat(
  connection: P2PDataConnection,
  close: () => void,
) {
  let timer: number | undefined;
  let pending = 0;
  let sequence = 0;
  let deadline = 0;
  let stopped = false;
  let resumed = false;

  function probe() {
    if (stopped) return;
    window.clearTimeout(timer);
    if (!connection.open) return close();
    const now = Date.now();
    if (!pending || (!resumed && now >= deadline)) {
      resumed = !!pending;
      pending = ++sequence;
      deadline = now + RESPONSE_TIMEOUT;
    } else if (!resumed && deadline - now < WAKE_GRACE) {
      // A probe issued just before sleep may have only milliseconds left.
      resumed = true;
      deadline = now + WAKE_GRACE;
    }
    // A burst of visibility/online events cannot keep a dead link alive.
    timer = window.setTimeout(() => {
      if (!resumed && Date.now() > deadline + WAKE_GRACE) probe();
      else close();
    }, Math.max(0, deadline - now));
    try { connection.send({ type: 'direct:ping', id: pending }); }
    catch { close(); }
  }
  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(probe, INTERVAL);
  }
  schedule();
  return {
    probe,
    receive(message: Record<string, unknown>) {
      if (message.type === 'direct:ping') {
        try { connection.send({ type: 'direct:pong', id: message.id }); }
        catch { close(); }
        return true;
      }
      if (message.type !== 'direct:pong') return false;
      if (pending && message.id === pending) {
        pending = 0;
        schedule();
      }
      return true;
    },
    stop() {
      stopped = true;
      window.clearTimeout(timer);
    },
  };
}
