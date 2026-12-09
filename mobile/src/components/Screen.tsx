import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/theme';

import { Icon } from './Icon';
import { Card, DemoNote, Problem } from './ui';

/**
 * The frame every screen sits in: pull to refresh, a spinner until the first answer, and the
 * server's own words when it fails. `children` runs only once there is data.
 */
export function Screen<T>({
  data,
  error,
  refreshing,
  refresh,
  children,
  tabRoot = false,
}: {
  data: T | null;
  error: string | null;
  refreshing: boolean;
  refresh(): void;
  children: (data: T) => ReactNode;
  /** A tab's own screen has no header above it, so it keeps clear of the status bar itself. */
  tabRoot?: boolean;
}) {
  const c = useTheme();
  return (
    <SafeAreaView edges={tabRoot ? ['top'] : []} style={[styles.page, { backgroundColor: c.page }]}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={c.muted} />}>
        <DemoNote />
        {!data && !error && <ActivityIndicator style={styles.loading} color={c.muted} />}
        {error && <Problem message={error} />}
        {data && children(data)}
      </ScrollView>
    </SafeAreaView>
  );
}

/** A section heading inside a card. */
export function Heading({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const c = useTheme();
  return (
    <View style={styles.headingRow}>
      <Text style={[styles.heading, { color: c.ink }]}>{children}</Text>
      {right}
    </View>
  );
}

/** A name on the left and a figure on the right. */
export function Line({ left, right, sub, rightColor, onPress }: { left: ReactNode; right?: ReactNode; sub?: ReactNode; rightColor?: string; onPress?: () => void }) {
  const c = useTheme();
  const body = (
    <View style={styles.line}>
      <View style={styles.grow}>
        {/* A sentence on its own wraps; a name beside a figure stays on one line. */}
        <Text numberOfLines={right === undefined ? undefined : 1} style={[styles.text, { color: c.ink }]}>
          {left}
        </Text>
        {sub ? (
          <Text numberOfLines={2} style={[styles.small, { color: c.muted }]}>
            {sub}
          </Text>
        ) : null}
      </View>
      {right !== undefined && <Text style={[styles.text, styles.figure, { color: rightColor ?? c.ink }]}>{right}</Text>}
      {onPress && <Icon name="right" size={16} color={c.faint} />}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button">
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** A big figure with a caption above it. */
export function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  const c = useTheme();
  return (
    <View style={[styles.stat, { backgroundColor: c.well }]}>
      <Text style={[styles.small, { color: c.muted }]}>{label}</Text>
      <Text style={[styles.statValue, { color: color ?? c.ink }]}>{value}</Text>
    </View>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <Text style={[styles.small, styles.mutedGap, { color: c.muted }]}>{children}</Text>;
}

/** Says plainly that changing things still happens on the website, for now. */
export function WebOnly({ what }: { what: string }) {
  const c = useTheme();
  return (
    <Card style={{ backgroundColor: c.well }}>
      <Text style={[styles.small, { color: c.muted }]}>{what} on trail.gripe for now. The app shows them but cannot change them yet.</Text>
    </Card>
  );
}

export const screenStyles = StyleSheet.create({
  row2: { flexDirection: 'row', gap: 8 },
  divider: { borderTopWidth: 1 },
});

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, paddingBottom: 40, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' },
  loading: { marginTop: 48 },
  headingRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 },
  heading: { fontSize: 17, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  grow: { flex: 1, minWidth: 0 },
  text: { fontSize: 15 },
  figure: { fontWeight: '500', fontVariant: ['tabular-nums'] },
  small: { fontSize: 12 },
  mutedGap: { marginTop: 4 },
  stat: { flex: 1, borderRadius: 12, padding: 12 },
  statValue: { fontSize: 18, fontWeight: '600', marginTop: 2, fontVariant: ['tabular-nums'] },
});
