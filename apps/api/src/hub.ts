// In-process fan-out of committed room events (ARCH 5; single API instance, assumption A5).
type Listener = (roomId: string, event: unknown) => void;
const listeners = new Set<Listener>();
export const hub = {
  on(l: Listener) { listeners.add(l); return () => listeners.delete(l); },
  emit(roomId: string, event: unknown) { for (const l of listeners) { try { l(roomId, event); } catch { /* a bad socket must not break others */ } } },
};
