import { StyleSheet, Text, View } from 'react-native';

import { getScreen } from '@/api/client';
import { MonthNav } from '@/components/MonthNav';
import { Heading, Line, Muted, Screen, Stat, screenStyles } from '@/components/Screen';
import { Bar, Card } from '@/components/ui';
import { money } from '@/format';
import { useMonth } from '@/month';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

const short = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', month: 'short' });

export default function Insights() {
  const c = useTheme();
  const { month } = useMonth();
  const load = useLoad(`insights:${month ?? ''}`, () => getScreen('insights', { m: month }));

  return (
    <Screen {...load}>
      {(data) => {
        const top = Math.max(1, ...data.trend.flatMap((t) => [t.income + t.otherIn, t.spend]));
        const catTop = Math.max(1, ...data.categories.map((x) => Math.max(x.total, x.before)));
        return (
          <>
            <MonthNav month={data.month} label={data.label} />
            <View style={screenStyles.row2}>
              <Stat label="Spent" value={money(data.spend, 'SGD')} />
              <Stat label="Income" value={money(data.income, 'SGD')} color={c.p1Ink} />
            </View>

            <Card>
              <Heading>Last 6 months</Heading>
              <View style={styles.chart}>
                {data.trend.map((t) => (
                  <View key={t.month} style={styles.bars}>
                    <View style={styles.pair}>
                      <View style={[styles.bar, { height: `${((t.income + t.otherIn) / top) * 100}%`, backgroundColor: c.p1 }]} />
                      <View style={[styles.bar, { height: `${(t.spend / top) * 100}%`, backgroundColor: c.p2 }]} />
                    </View>
                    <Text style={[styles.axis, { color: c.muted }]}>{short(t.month)}</Text>
                  </View>
                ))}
              </View>
              <Text style={[styles.key, { color: c.muted }]}>
                <Text style={{ color: c.p1Ink }}>■</Text> Money in <Text style={{ color: c.p2Ink }}>■</Text> Spent
              </Text>
            </Card>

            <Card>
              <Heading>Highlights</Heading>
              {data.lines.length ? data.lines.map((l, i) => <Line key={i} left={l.text} />) : <Muted>Nothing unusual yet. This fills in once there&apos;s a month or two.</Muted>}
            </Card>

            <Card>
              <Heading>Categories</Heading>
              {data.categories.length === 0 && <Muted>No spending this month yet.</Muted>}
              {data.categories.map((x) => (
                <View key={x.name} style={styles.cat}>
                  <Line left={x.name} right={money(x.total, 'SGD')} sub={x.before ? `${money(x.before, 'SGD')} by now last month` : undefined} />
                  <Bar fraction={x.total / catTop} color={c.p2} />
                </View>
              ))}
            </Card>

            <Card>
              <Heading>Top merchants</Heading>
              {data.merchants.length === 0 && <Muted>No spending this month yet.</Muted>}
              {data.merchants.map((m) => (
                <Line key={m.name} left={m.name} sub={`${m.n} ${m.n === 1 ? 'payment' : 'payments'}`} right={money(m.total, 'SGD')} />
              ))}
            </Card>

            <Card>
              <Heading>Small spends that add up</Heading>
              {data.leaks.length === 0 && <Muted>No small buys piling up this month.</Muted>}
              {data.leaks.map((l) => (
                <Line key={l.name} left={l.name} sub={`${l.count} buys`} right={money(l.total, 'SGD')} />
              ))}
            </Card>
          </>
        );
      }}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: 'row', height: 120, gap: 6, marginTop: 8 },
  bars: { flex: 1, alignItems: 'center' },
  pair: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  bar: { width: 9, borderTopLeftRadius: 3, borderTopRightRadius: 3, minHeight: 2 },
  axis: { fontSize: 11, marginTop: 4 },
  key: { fontSize: 12, marginTop: 8 },
  cat: { marginBottom: 6 },
});
