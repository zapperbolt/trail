// Passkeys on the phone: Face ID, a fingerprint or the phone's PIN instead of an emailed code.
// The phone makes and keeps the private key; Trail stores only the public one, as on the website.
// For iOS, trail.gripe must list this app (/.well-known/apple-app-site-association); for Android,
// /.well-known/assetlinks.json. Neither works in Expo Go: it needs a build of this app.

import { Platform } from 'react-native';
import * as Passkeys from 'react-native-passkeys';

import { addPhonePasskey, getPasskeyChallenge, getPasskeyOptions, passkeySignIn } from '@/api/client';

/**
 * True where this build can use passkeys. Not in a browser: the web build is for previewing
 * screens, and a browser would sign for its own address, not Trail's.
 */
export function canUsePasskeys(): boolean {
  if (Platform.OS === 'web') return false;
  try {
    return Passkeys.isSupported();
  } catch {
    return false;
  }
}

/** True when the person closed the prompt: nothing to say about it. */
export function cancelled(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /cancel|NotAllowed|1001/i.test(text);
}

const deviceName = () => (Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone') : 'Android phone');

/** Makes a passkey on this phone and adds it. False when the prompt was closed. */
export async function addPasskeyHere(): Promise<boolean> {
  const o = await getPasskeyOptions();
  const cred = await Passkeys.create({
    challenge: o.challenge,
    rp: { name: 'Trail', id: o.rpId },
    user: { id: o.userId, name: 'Trail', displayName: 'Trail' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    // Kept on the phone under Trail's name, so signing in needs no list of passkeys from the server.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: o.exclude.map((id) => ({ type: 'public-key' as const, id })),
    attestation: 'none',
    timeout: 60_000,
  });
  if (!cred) return false;
  const publicKey = cred.response.getPublicKey();
  if (!publicKey) throw new Error('This phone offers a kind of passkey Trail cannot use.');
  await addPhonePasskey({
    id: cred.id,
    clientDataJSON: cred.response.clientDataJSON,
    publicKey,
    // Only ES256 was asked for, so that is what the phone made.
    alg: cred.response.publicKeyAlgorithm ?? -7,
    name: deviceName(),
  });
  return true;
}

/** Signs in with a passkey on this phone. Returns the token to keep, or null when the prompt was closed. */
export async function signInWithPasskey(): Promise<string | null> {
  const o = await getPasskeyChallenge();
  const got = await Passkeys.get({ challenge: o.challenge, rpId: o.rpId, userVerification: 'required', timeout: 60_000 });
  if (!got) return null;
  return passkeySignIn({
    id: got.id,
    clientDataJSON: got.response.clientDataJSON,
    authenticatorData: got.response.authenticatorData,
    signature: got.response.signature,
  });
}
