import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { AuthProvider, useAuth } from '@/auth';
import { MonthProvider } from '@/month';
import { PrefsProvider } from '@/prefs';
import { useScheme, useTheme } from '@/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <AuthProvider>
      <PrefsProvider>
        <MonthProvider>
          <Root />
        </MonthProvider>
      </PrefsProvider>
    </AuthProvider>
  );
}

function Root() {
  const { ready, signedIn } = useAuth();
  const scheme = useScheme();
  const c = useTheme();

  // The splash stays up until we know whether this phone is signed in.
  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider value={{ ...base, colors: { ...base.colors, background: c.page, card: c.card, border: c.line, text: c.ink, primary: c.p1Ink } }}>
      <Stack screenOptions={{ headerShown: false, headerBackButtonDisplayMode: 'minimal', headerTintColor: c.p1Ink, headerStyle: { backgroundColor: c.page }, headerShadowVisible: false }}>
        {/* Only signing in is reachable without a token, as on the web. Every screen is listed so none is left unguarded. */}
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="review" options={{ headerShown: true, title: 'To check' }} />
          <Stack.Screen name="insights" options={{ headerShown: true, title: 'Insights' }} />
          <Stack.Screen name="budgets" options={{ headerShown: true, title: 'Budgets' }} />
          <Stack.Screen name="accounts" options={{ headerShown: true, title: 'Accounts' }} />
          <Stack.Screen name="subscriptions" options={{ headerShown: true, title: 'Subscriptions' }} />
          <Stack.Screen name="settings" options={{ headerShown: true, title: 'Settings' }} />
          <Stack.Screen name="transaction/[id]" options={{ headerShown: true, title: '' }} />
          <Stack.Screen name="email/[id]" options={{ headerShown: true, title: 'Original email' }} />
          <Stack.Screen name="import" options={{ headerShown: true, title: 'Import statement' }} />
          <Stack.Screen name="add" options={{ headerShown: true, title: 'Add', presentation: 'modal' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
    </ThemeProvider>
  );
}
