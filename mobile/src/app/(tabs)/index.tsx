import { router } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getHome } from '@/api/client';
import { useAuth } from '@/auth';
import { Icon } from '@/components/Icon';
import { MonthNav } from '@/components/MonthNav';
import { TxRow } from '@/components/TxRow';
import { Bar, Card, DemoNote, Problem } from '@/components/ui';
import { money, moneyParts } from '@/format';
import { useMonth } from '@/month';
import { levelFill, useTheme } from '@/theme';
import { useLoad } from '@/use-load';

const due = (n: number) => (n === 0 ? 'about now' : n === 1 ? 'tomorrow' : `in ${n} days`);

export default function Home() {
  const c = useTheme();
  const { signOut } = useAuth();
  const { month } = useMonth();
  const { data, error, refreshing, refresh } = useLoad(`home:${month ?? ''}`, () => getHome(month));

  const sgd = data?.summary.find((s) => s.currency === 'SGD');
  const others = data?.summary.filter((s) => s.currency !== 'SGD') ?? [];
  const cats = data?.categories.filter((x) => x.currency === 'SGD') ?? [];
  const catTotal = Math.max(1, cats.reduce((s, x) => s + x.total, 0));
  const spent = sgd?.spend ?? 0;
  const parts = moneyParts(spent);
  const change = data && data.prevSpend > 0 && spent > 0 ? Math.round(((spent - data.prevSpend) / data.prevSpend) * 100) : null;
  const stale = data?.ages.filter((a) => a.bank !== 'Other' && a.days >= 7) ?? [];

  return (
    <SafeAreaView edges={['top']} style={[styles.page, { backgroundColor: c.page }]}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={c.muted} />}>
        <View style={styles.top}>
          <Text style={[styles.wordmark, { color: c.ink }]}>
            Trail<Text style={{ color: c.p2Ink }}>.</Text>
          </Text>
          <Pressable onPress={signOut} hitSlop={12} accessibilityRole="button" accessibilityLabel="Lock" style={styles.lock}>
            <Icon name="lock" color={c.muted} />
          </Pressable>
        </View>
        <DemoNote />

        {!data && !error && <ActivityIndicator style={styles.loading} color={c.muted} />}
        {error && <Problem message={error} />}

        {data && (
          <>
            <MonthNav month={data.month} label={data.label} />

            <Card style={styles.centre}>
              <Text style={[styles.small, { color: c.muted }]}>Spent this month</Text>
              <Text style={[styles.figure, { color: c.ink }]}>
                {parts.whole}
                <Text style={{ color: c.muted }}>{parts.cents}</Text>
              </Text>
              <View style={styles.pair}>
                <View style={[styles.tint, { backgroundColor: c.tint1 }]}>
                  <Text style={[styles.tiny, { color: c.muted }]}>Income</Text>
                  <Text style={[styles.inAmount, { color: c.p1Ink }]}>{money(sgd?.income ?? 0, 'SGD')}</Text>
                </View>
                <View style={[styles.tint, { backgroundColor: c.tint1 }]}>
                  <Text style={[styles.tiny, { color: c.muted }]}>Other in</Text>
                  <Text style={[styles.inAmount, { color: c.p1Ink }]}>{money(sgd?.otherIn ?? 0, 'SGD')}</Text>
                </View>
              </View>
              {data.held.total !== null && (
                <View style={[styles.held, { backgroundColor: c.well }]}>
                  <View style={styles.grow}>
                    <Text style={[styles.small, { color: c.muted }]}>You have about</Text>
                    {data.held.savings > 0 && <Text style={[styles.tiny, { color: c.muted }]}>{money(data.held.savings, 'SGD')} of it saved</Text>}
                  </View>
                  <Text style={[styles.strong, { color: c.ink }]}>{money(data.held.total, 'SGD')}</Text>
                </View>
              )}
              {change !== null && Math.abs(change) >= 1 && (
                <Text style={[styles.tiny, styles.gapTop, { color: c.muted }]}>
                  Spending is {change > 0 ? 'up' : 'down'} {Math.abs(change)}% on {data.pace.state === 'current' ? 'the same point last month' : 'the month before'}.
                </Text>
              )}
              {others.map((o) => (
                <Text key={o.currency} style={[styles.tiny, styles.gapTop, { color: c.muted }]}>
                  Also {o.currency}:{o.income + o.otherIn > 0 ? ` in ${money(o.income + o.otherIn, o.currency)} ·` : ''} out {money(o.spend, o.currency)}
                </Text>
              ))}
            </Card>

            {data.today && (
              <Card>
                <View style={styles.between}>
                  <Text style={[styles.heading, { color: c.ink }]}>Today</Text>
                  <Text style={[styles.strong, { color: c.ink }]}>{money(data.today.spent, 'SGD')}</Text>
                </View>
                {data.today.spent === 0 && <Text style={[styles.small, { color: c.muted }]}>Nothing spent yet today.</Text>}
              </Card>
            )}

            {data.pace.budget && data.pace.level ? (
              <Pressable onPress={() => router.push('/budgets')} accessibilityRole="button">
              <Card>
                <View style={styles.between}>
                  <Text style={[styles.heading, { color: c.ink }]}>Budget</Text>
                  <Text style={[styles.small, { color: c.muted }]}>
                    {money(spent, 'SGD')} of {money(data.pace.budget, 'SGD')}
                  </Text>
                </View>
                <View style={styles.gapTop}>
                  <Bar fraction={data.pace.level.pct / 100} color={levelFill(c, data.pace.level.level)} />
                </View>
                {data.pace.level.level === 'over' && (
                  <Text style={[styles.small, styles.gapTop, { color: c.bad }]}>Over budget by {money(spent - data.pace.budget, 'SGD')}.</Text>
                )}
                {data.pace.level.level === 'warn' && <Text style={[styles.small, styles.gapTop, { color: c.warn }]}>{data.pace.level.pct}% of the budget is used.</Text>}
                {data.pace.state === 'current' && (
                  <Text style={[styles.small, styles.gapTop, { color: c.muted }]}>
                    On track for <Text style={{ fontWeight: '500', color: data.pace.forecast > data.pace.budget ? c.warn : c.muted }}>{money(data.pace.forecast, 'SGD')}</Text>
                  </Text>
                )}
              </Card>
              </Pressable>
            ) : (
              data.pace.state === 'current' && (
                <Card>
                  <Text style={[styles.heading, { color: c.ink }]}>On track for {money(data.pace.forecast, 'SGD')}</Text>
                </Card>
              )
            )}

            {data.reviewCount > 0 && (
              <Pressable onPress={() => router.push('/review')} accessibilityRole="button">
              <Card style={styles.line}>
                <View style={[styles.tile, { backgroundColor: c.tint2 }]}>
                  <Icon name="alert" size={18} color={c.p2Ink} />
                </View>
                <View style={styles.grow}>
                  <Text style={[styles.heading, { color: c.ink }]}>{data.reviewCount} to check</Text>
                  <Text style={[styles.tiny, { color: c.muted }]}>Emails the app wasn&apos;t sure about</Text>
                </View>
                <Icon name="right" size={16} color={c.faint} />
              </Card>
              </Pressable>
            )}

            {stale.length > 0 && (
              <Card>
                <Text style={[styles.small, { color: c.muted }]}>
                  No alerts from {stale.map((s) => `${s.bank} for ${s.days} days`).join(', ')}. Check Gmail is still forwarding them.
                </Text>
              </Card>
            )}

            <Card>
              <View style={styles.between}>
                <Text style={[styles.heading, { color: c.ink }]}>Where it went</Text>
                <Pressable onPress={() => router.push('/insights')} hitSlop={8} accessibilityRole="link">
                  <Text style={[styles.small, styles.medium, { color: c.p1Ink }]}>Insights</Text>
                </Pressable>
              </View>
              {cats.length === 0 && <Text style={[styles.small, styles.gapTop, { color: c.muted }]}>No spending this month yet.</Text>}
              {cats.slice(0, 3).map((x) => (
                <View key={x.name} style={styles.cat}>
                  <View style={styles.between}>
                    <Text numberOfLines={1} style={[styles.small, styles.grow, { color: c.ink }]}>
                      {x.name} <Text style={{ color: c.muted }}>{Math.round((x.total / catTotal) * 100)}%</Text>
                    </Text>
                    <Text style={[styles.small, styles.medium, { color: c.ink }]}>{money(x.total, 'SGD')}</Text>
                  </View>
                  <View style={styles.barGap}>
                    <Bar fraction={x.total / catTotal} color={c.p2} />
                  </View>
                </View>
              ))}
            </Card>

            {data.comingUp.length > 0 && (
              <Card>
                <Text style={[styles.heading, { color: c.ink }]}>This week</Text>
                {data.comingUp.map((r) => (
                  <View key={r.key} style={[styles.between, styles.listLine]}>
                    <Text numberOfLines={1} style={[styles.small, styles.grow, { color: c.ink }]}>
                      {r.name} <Text style={{ color: c.muted }}>{due(r.inDays)}</Text>
                    </Text>
                    <Text style={[styles.small, styles.medium, { color: c.ink }]}>{money(r.amount, 'SGD')}</Text>
                  </View>
                ))}
              </Card>
            )}

            {data.sources.length > 0 && (
              <Card>
                <Text style={[styles.heading, { color: c.ink }]}>Where it came from</Text>
                {data.sources.map((s) => (
                  <View key={s.name + s.currency} style={[styles.between, styles.listLine]}>
                    <Text numberOfLines={1} style={[styles.small, styles.grow, { color: s.id === null ? c.muted : c.ink }]}>
                      {s.name} <Text style={{ color: c.muted }}>×{s.n}</Text>
                    </Text>
                    <Text style={[styles.small, styles.medium, { color: c.p1Ink }]}>{money(s.total, s.currency)}</Text>
                  </View>
                ))}
              </Card>
            )}

            <Card>
              <View style={styles.between}>
                <Text style={[styles.heading, { color: c.ink }]}>History</Text>
                <Pressable onPress={() => router.navigate('/activity')} hitSlop={8} accessibilityRole="link">
                  <Text style={[styles.small, styles.medium, { color: c.p1Ink }]}>See all</Text>
                </Pressable>
              </View>
              {data.recent.length === 0 ? (
                <Text style={[styles.small, styles.empty, { color: c.muted }]}>Nothing yet. Bank alerts show up here once Gmail forwards them.</Text>
              ) : (
                data.recent.map((t, i) => (
                  <View key={t.id} style={i > 0 ? { borderTopWidth: 1, borderTopColor: c.line } : null}>
                    <TxRow t={t} />
                  </View>
                ))
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' },
  top: { alignItems: 'center', justifyContent: 'center' },
  wordmark: { fontSize: 30, fontWeight: '800', letterSpacing: -1 },
  lock: { position: 'absolute', right: 0 },
  loading: { marginTop: 48 },
  centre: { alignItems: 'center', padding: 20 },
  figure: { fontSize: 36, fontWeight: '700', letterSpacing: -1, marginTop: 4, fontVariant: ['tabular-nums'] },
  pair: { flexDirection: 'row', gap: 8, marginTop: 16, alignSelf: 'stretch' },
  tint: { flex: 1, borderRadius: 12, padding: 12 },
  inAmount: { fontSize: 18, fontWeight: '600', marginTop: 2, fontVariant: ['tabular-nums'] },
  held: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, padding: 12, marginTop: 8, alignSelf: 'stretch' },
  between: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  tile: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minWidth: 0 },
  heading: { fontSize: 17, fontWeight: '700' },
  strong: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  small: { fontSize: 14 },
  medium: { fontWeight: '500', fontVariant: ['tabular-nums'] },
  tiny: { fontSize: 12 },
  gapTop: { marginTop: 10 },
  cat: { marginTop: 12 },
  barGap: { marginTop: 6 },
  listLine: { paddingVertical: 6 },
  empty: { textAlign: 'center', paddingVertical: 24 },
});
