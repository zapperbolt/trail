import { useEffect, useState } from 'react';

import { useChanges } from './changes';
import { useAmountsHidden } from './format';

interface Loaded<T> {
  data: T | null;
  error: string | null;
  /** True while a pull-to-refresh is running. */
  refreshing: boolean;
  refresh(): void;
}

/**
 * Loads something when `key` changes, and again after this phone changes anything, keeping
 * what is on screen until the new answer arrives.
 */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [round, setRound] = useState(0);
  const changes = useChanges();
  // Figures redraw at once when amounts are hidden or shown.
  useAmountsHidden();

  useEffect(() => {
    let live = true;
    load()
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : 'Something went wrong.');
      })
      .finally(() => {
        if (live) setRefreshing(false);
      });
    return () => {
      live = false;
    };
    // `load` is a new function on every render; `key` says when the request really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round, changes]);

  return {
    data,
    error,
    refreshing,
    refresh: () => {
      setRefreshing(true);
      setRound((n) => n + 1);
    },
  };
}
