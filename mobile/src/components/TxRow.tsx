import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { LedgerRow } from '@/api/types';
import { DIRECTION_LABEL, money, sgtShortDay, sgtTime } from '@/format';
import { useTheme } from '@/theme';

import { Icon, iconFor } from './Icon';

/** One transaction in a list; tapping it opens the transaction. `meta` picks what sits beside it: the date, or the time under a day heading. */
export function TxRow({ t, meta = 'date' }: { t: LedgerRow; meta?: 'date' | 'time' }) {
  const c = useTheme();
  const incoming = t.direction === 'credit' || t.direction === 'refund';
  const sign = incoming ? '+' : t.direction === 'debit' ? '−' : '';
  const title = t.counterparty ?? DIRECTION_LABEL[t.direction ?? ''] ?? 'Needs a look';
  const category =
    t.category_name ??
    (t.direction === 'transfer' ? 'Transfer' : t.direction === 'debit' || t.direction === 'credit' ? 'Uncategorised' : DIRECTION_LABEL[t.direction ?? '']);
  const sub = [meta === 'time' ? sgtTime(t.occurred_at) : null, category].filter(Boolean).join(' · ');
  const toCheck = !!t.needs_review && !t.confirmed_at;

  return (
    <Pressable onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: String(t.id) } })} accessibilityRole="button" style={[styles.row, t.ignored ? styles.ignored : null]}>
      <View style={[styles.tile, { backgroundColor: c.well }]}>
        <Icon name={iconFor(t.category_name, t.direction)} size={18} color={c.tile} />
      </View>
      <View style={styles.middle}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={[styles.title, { color: c.ink }]}>
            {title}
          </Text>
          {toCheck && <Text style={[styles.badge, { backgroundColor: c.tint2, color: c.p2Ink }]}>check</Text>}
        </View>
        <Text numberOfLines={1} style={[styles.sub, { color: c.muted }]}>
          {sub}
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={[styles.amount, { color: incoming ? c.p1Ink : c.ink }]}>
          {sign}
          {money(t.amount_minor, t.currency, false)}
        </Text>
        {meta === 'date' && <Text style={[styles.sub, { color: c.muted }]}>{sgtShortDay(t.occurred_at)}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  ignored: { opacity: 0.5 },
  tile: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  middle: { flex: 1, minWidth: 0 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flexShrink: 1, fontSize: 16, fontWeight: '500' },
  badge: { fontSize: 10, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  sub: { fontSize: 12, marginTop: 1 },
  right: { alignItems: 'flex-end' },
  amount: { fontSize: 16, fontWeight: '500', fontVariant: ['tabular-nums'] },
});
