// Who is signed in on this phone. The token is kept in the phone's secure
// storage (Keychain on iOS, Keystore on Android), never in plain storage.

import * as SecureStore from 'expo-secure-store';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { setRenewedHandler, setSignedOutHandler, setToken } from '@/api/client';

const KEY = 'trail_token';
// Secure storage does not exist in a browser. The web build is only for previewing
// screens, so there the token is kept for the tab alone and goes when the tab is closed.
const web = Platform.OS === 'web';
const store = {
  get: () => (web ? Promise.resolve(globalThis.sessionStorage?.getItem(KEY) ?? null) : SecureStore.getItemAsync(KEY)),
  set: (v: string) => (web ? Promise.resolve(globalThis.sessionStorage?.setItem(KEY, v)) : SecureStore.setItemAsync(KEY, v)),
  remove: () => (web ? Promise.resolve(globalThis.sessionStorage?.removeItem(KEY)) : SecureStore.deleteItemAsync(KEY)),
};

interface Auth {
  /** False until the stored token has been looked up. */
  ready: boolean;
  signedIn: boolean;
  signIn(token: string): Promise<void>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  async function signOut() {
    setToken(null);
    setSignedIn(false);
    await store.remove().catch(() => {});
  }

  async function signIn(token: string) {
    setToken(token);
    setSignedIn(true);
    await store.set(token);
  }

  useEffect(() => {
    let live = true;
    (async () => {
      const stored = await store.get().catch(() => null);
      if (!live) return;
      if (stored) {
        setToken(stored);
        setSignedIn(true);
      }
      setReady(true);
    })();
    // The server refusing the token (removed, or signed out everywhere) signs this phone out.
    setSignedOutHandler(() => void signOut());
    setRenewedHandler((fresh) => {
      void store.set(fresh).catch(() => {});
    });
    return () => {
      live = false;
      setSignedOutHandler(null);
      setRenewedHandler(null);
    };
  }, []);

  return <AuthContext value={{ ready, signedIn, signIn, signOut }}>{children}</AuthContext>;
}

export function useAuth(): Auth {
  const auth = use(AuthContext);
  if (!auth) throw new Error('useAuth needs an AuthProvider above it');
  return auth;
}
