import { router, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { act } from '@/api/client';
import { useAuth } from '@/auth';
import { FormError, Toggle, useSubmit } from '@/components/form';
import { Icon, type IconName } from '@/components/Icon';
import { Card } from '@/components/ui';
import { usePrefs } from '@/prefs';
import { useTheme } from '@/theme';

// The pages without their own tab, as the web's phone layout puts them under More.
const PAGES: { href: Href; label: string; icon: IconName; sub: string }[] = [
  { href: '/add', label: 'Add by hand', icon: 'plus', sub: 'Cash, or anything no bank email covers' },
  { href: '/review', label: 'To check', icon: 'alert', sub: 'Unsure emails, likely pairs, names with no category' },
  { href: '/insights', label: 'Insights', icon: 'chart', sub: 'Trends, top merchants, small spends' },
  { href: '/budgets', label: 'Budgets', icon: 'target', sub: 'Monthly budget, categories and goals' },
  { href: '/accounts', label: 'Accounts', icon: 'card', sub: 'Balances and cards' },
  { href: '/subscriptions', label: 'Subscriptions', icon: 'repeat', sub: 'Charges that repeat' },
  { href: '/import', label: 'Import statement', icon: 'card', sub: 'A DBS or POSB statement PDF' },
  { href: '/settings', label: 'Settings', icon: 'settings', sub: 'Bank emails, categories, your data' },
];

export default function More() {
  const c = useTheme();
  const { signOut } = useAuth();
  const { hideAmounts, reviewCount } = usePrefs();
  const hide = useSubmit();
  return (
    <SafeAreaView edges={['top']} style={[styles.page, { backgroundColor: c.page }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: c.ink }]}>More</Text>
        <Card style={styles.list}>
          {PAGES.map((p, i) => (
            <Pressable
              key={p.label}
              onPress={() => router.push(p.href)}
              accessibilityRole="button"
              style={[styles.item, i > 0 && { borderTopWidth: 1, borderTopColor: c.line }]}>
              <View style={[styles.tile, { backgroundColor: c.well }]}>
                <Icon name={p.icon} size={18} color={c.tile} />
              </View>
              <View style={styles.grow}>
                <Text style={[styles.label, { color: c.ink }]}>{p.label}</Text>
                <Text style={[styles.sub, { color: c.muted }]}>{p.sub}</Text>
              </View>
              {p.href === '/review' && reviewCount > 0 && (
                <Text style={[styles.badge, { backgroundColor: c.p2, color: c.onP2 }]} accessibilityLabel={`${reviewCount} to check`}>
                  {reviewCount}
                </Text>
              )}
              <Icon name="right" size={16} color={c.faint} />
            </Pressable>
          ))}
        </Card>
        {/* As in the website's menu: a quick way to hide figures in public. */}
        <Card>
          <Toggle label="Hide amounts" value={hideAmounts} onChange={() => hide.submit(() => act('settings', 'toggleHide'))} />
          <FormError message={hide.error} />
        </Card>
        <Pressable onPress={signOut} accessibilityRole="button" style={[styles.lock, { borderColor: c.line, backgroundColor: c.card }]}>
          <Icon name="lock" size={18} color={c.muted} />
          <Text style={[styles.label, { color: c.ink }]}>Lock</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
  list: { paddingVertical: 4 },
  badge: { minWidth: 22, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 11, overflow: 'hidden', textAlign: 'center', fontSize: 12, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  tile: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1 },
  label: { fontSize: 16, fontWeight: '500' },
  sub: { fontSize: 12, marginTop: 1 },
  lock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingVertical: 12 },
});
