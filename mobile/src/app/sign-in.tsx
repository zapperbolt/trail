import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DEMO, requestCode, verifyCode } from '@/api/client';
import { cancelled, canUsePasskeys, signInWithPasskey } from '@/passkeys';
import { useAuth } from '@/auth';
import { Card, DemoNote } from '@/components/ui';
import { useTheme } from '@/theme';

/** Sign in with a code emailed to you: the same two steps as the web. */
export default function SignIn() {
  const c = useTheme();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(step: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const askForCode = () =>
    run(async () => {
      const clean = email.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(clean)) throw new Error('Enter your email address.');
      await requestCode(clean);
      setEmail(clean);
      setSent(true);
    });

  const withPasskey = () =>
    run(async () => {
      try {
        const token = await signInWithPasskey();
        if (token) await signIn(token);
      } catch (e) {
        if (!cancelled(e)) throw e;
      }
    });

  const checkCode = () =>
    run(async () => {
      if (!code.trim()) throw new Error('Enter the code from the email.');
      await signIn(await verifyCode(email, code.trim()));
    });

  const field = [styles.field, { backgroundColor: c.card, borderColor: c.line, color: c.ink }];

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: c.page }]}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.middle}>
        <Text style={[styles.wordmark, { color: c.ink }]}>
          Trail<Text style={{ color: c.p2Ink }}>.</Text>
        </Text>
        <Text style={[styles.tagline, { color: c.muted }]}>Where&apos;d it go.</Text>

        <Card style={styles.card}>
          {!sent ? (
            <>
              <Text style={[styles.label, { color: c.ink }]}>Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={askForCode}
                style={field}
                placeholder="you@example.com"
                placeholderTextColor={c.faint}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                accessibilityLabel="Email"
              />
              <Button label="Email me a code" busy={busy} onPress={askForCode} />
              {canUsePasskeys() && !DEMO && (
                <Pressable onPress={withPasskey} disabled={busy} hitSlop={8} accessibilityRole="button">
                  <Text style={[styles.link, { color: c.p1Ink }]}>Sign in with a passkey</Text>
                </Pressable>
              )}
            </>
          ) : (
            <>
              <Text style={[styles.label, { color: c.ink }]}>Code</Text>
              <Text style={[styles.help, { color: c.muted }]}>If {email} has an account, a code is on its way.</Text>
              <TextInput
                value={code}
                onChangeText={setCode}
                onSubmitEditing={checkCode}
                style={field}
                placeholder="123456"
                placeholderTextColor={c.faint}
                autoComplete="one-time-code"
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                returnKeyType="done"
                accessibilityLabel="Code"
                autoFocus
              />
              <Button label="Sign in" busy={busy} onPress={checkCode} />
              <Pressable
                onPress={() => {
                  setSent(false);
                  setCode('');
                  setError(null);
                }}
                hitSlop={8}
                accessibilityRole="button">
                <Text style={[styles.link, { color: c.p1Ink }]}>Use a different email</Text>
              </Pressable>
            </>
          )}
          {error && (
            <Text style={[styles.error, { color: c.bad }]} accessibilityLiveRegion="polite">
              {error}
            </Text>
          )}
        </Card>
        <View style={styles.note}>
          <DemoNote />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Button({ label, busy, onPress }: { label: string; busy: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      style={({ pressed }) => [styles.button, { backgroundColor: c.p1, opacity: busy || pressed ? 0.7 : 1 }]}>
      {busy ? <ActivityIndicator color={c.onP1} /> : <Text style={[styles.buttonText, { color: c.onP1 }]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  middle: { flex: 1, justifyContent: 'center', paddingHorizontal: 20, maxWidth: 480, width: '100%', alignSelf: 'center' },
  wordmark: { fontSize: 44, fontWeight: '800', letterSpacing: -1.5, textAlign: 'center' },
  tagline: { fontSize: 14, textAlign: 'center', marginTop: 2 },
  card: { marginTop: 28 },
  label: { fontSize: 14, fontWeight: '500' },
  help: { fontSize: 12, marginTop: 2 },
  field: { marginTop: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16 },
  button: { marginTop: 12, borderRadius: 12, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  link: { fontSize: 14, fontWeight: '500', textAlign: 'center', marginTop: 14 },
  error: { fontSize: 14, marginTop: 12 },
  note: { marginTop: 16 },
});
