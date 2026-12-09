import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { DEMO } from '@/api/client';
import { useTheme } from '@/theme';

/** The rounded white panel every section sits in. */
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useTheme();
  return <View style={[styles.card, { backgroundColor: c.card, borderColor: c.line }, style]}>{children}</View>;
}

/** A thin progress bar. `fraction` is 0 to 1. */
export function Bar({ fraction, color }: { fraction: number; color: string }) {
  const c = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: c.well }]}>
      <View style={[styles.barFill, { width: `${Math.max(0, Math.min(1, fraction)) * 100}%`, backgroundColor: color }]} />
    </View>
  );
}

/** Says plainly when the figures on screen are made up. */
export function DemoNote() {
  const c = useTheme();
  if (!DEMO) return null;
  return <Text style={[styles.demo, { backgroundColor: c.tint2, color: c.p2Ink }]}>Sample data. This app is not connected to Trail yet.</Text>;
}

/** Shown in place of a screen that could not load. */
export function Problem({ message }: { message: string }) {
  const c = useTheme();
  return (
    <Card style={styles.problem}>
      <Text style={{ color: c.bad, fontSize: 14 }}>{message}</Text>
      <Text style={{ color: c.muted, fontSize: 12, marginTop: 4 }}>Pull down to try again.</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 16 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  demo: { fontSize: 12, fontWeight: '500', textAlign: 'center', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, overflow: 'hidden' },
  problem: { marginTop: 12 },
});
