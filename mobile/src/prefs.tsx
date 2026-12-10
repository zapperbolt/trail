import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { getPrefs } from './api/client';
import { useAuth } from './auth';
import { useChanges } from './changes';
import { setAmountsHidden } from './format';

/** What the website's layout gives every page: colours, light or dark, hidden amounts, pay day. */
export interface Prefs {
  theme: { p1: string; p2: string };
  mode: 'light' | 'dark' | 'system';
  hideAmounts: boolean;
  payRule: { kind: 'day' | 'first' | 'last'; day: number; shift: 'none' | 'before' | 'after' };
  reviewCount: number;
}

/** Trail's own look, used until a person's arrives and after signing out. */
export const DEFAULT_PREFS: Prefs = {
  theme: { p1: '#3f4a5a', p2: '#3b5bff' },
  mode: 'system',
  hideAmounts: false,
  payRule: { kind: 'first', day: 1, shift: 'none' },
  reviewCount: 0,
};

const PrefsContext = createContext<Prefs>(DEFAULT_PREFS);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const { signedIn } = useAuth();
  const changes = useChanges();
  // What the server last said, kept apart from who is signed in so signing out shows Trail's own look at once.
  const [loaded, setLoaded] = useState<Prefs | null>(null);
  // Signing out forgets the last person's settings, so the next person never starts with them.
  const [wasSignedIn, setWasSignedIn] = useState(signedIn);
  if (wasSignedIn !== signedIn) {
    setWasSignedIn(signedIn);
    if (!signedIn) setLoaded(null);
  }
  const prefs = signedIn && loaded ? loaded : DEFAULT_PREFS;
  // Hidden until the settings say otherwise: a slow or failed read must not show every figure.
  const hidden = signedIn && (loaded?.hideAmounts ?? true);
  useEffect(() => setAmountsHidden(hidden), [hidden]);

  // Read again after every change this phone makes, so a new colour shows at once.
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    getPrefs()
      .then((p) => {
        if (live) setLoaded(p);
      })
      // A failed read keeps the look on screen; each screen says for itself when it cannot load.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [signedIn, changes]);

  return <PrefsContext.Provider value={prefs}>{children}</PrefsContext.Provider>;
}

export const usePrefs = () => useContext(PrefsContext);
