const listeners = new Set<(roomId: string) => void>();

/** A participant's own input was refused because the host's board no longer has that item. */
export const notifyInputNotApplied = (roomId: string) => {
  for (const listener of [...listeners]) listener(roomId);
};

export const subscribeToInputNotApplied = (listener: (roomId: string) => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
