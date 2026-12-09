import { useSyncExternalStore } from 'react';

// Counts the changes this phone has made. Every screen loads again when it moves, so a list
// never shows a transaction as it was before you edited it somewhere else.
let count = 0;
const listeners = new Set<() => void>();

export function changed(): void {
  count += 1;
  for (const l of listeners) l();
}

export function useChanges(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => count,
  );
}
