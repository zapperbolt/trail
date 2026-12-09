import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getScreen } from '@/api/client';
import { MonthNav } from '@/components/MonthNav';
import { Heading, Line, Muted, Screen, Stat, screenStyles } from '@/components/Screen';
import { TxRow } from '@/components/TxRow';
import { Card } from '@/components/ui';
import { dayLabel, money } from '@/format';
import { useMonth } from '@/month';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** Spending for each day of the month, as the web's Calendar shows it. */
export default function Calendar() {
  const c = useTheme();
  const { month } = useMonth();
  const [day, setDay] = useState<string | undefined>(undefined);
  const load = useLoad(`calendar:${month ?? ''}:${day ?? ''}`, () => getScreen('calendar', { m: month, d: day }));

  return (
    <Screen {...load} tabRoot>
      {(data) => {
        const cells = data.days.map((d) => ({ day: d, n: Number(d.slice(8)), spend: data.spend[d] ?? 0, future: d > data.today }));
        // Monday first, as on the web.
        const lead = (new Date(`${data.days[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
        const past = cells.filter((x) => !x.future);
        const max = Math.max(1, ...cells.map((x) => x.spend));
        const total = past.reduce((s, x) => s + x.spend, 0);
        const busiest = past.reduce<(typeof past)[number] | null>((b, x) => (x.spend > (b?.spend ?? 0) ? x : b), null);
        return (
          <>
            <MonthNav month={data.month} label={data.label} />
            <Card>
              <View style={styles.week}>
                {WEEK.map((w, i) => (
                  <Text key={i} style={[styles.weekday, { color: c.muted }]}>
                    {w}
                  </Text>
                ))}
              </View>
              <View style={styles.grid}>
                {Array.from({ length: lead }, (_, i) => (
                  <View key={`lead${i}`} style={styles.cell} />
                ))}
                {cells.map((x) => {
                  // Deeper colour for a bigger day, from the theme's second colour.
                  const strength = x.spend > 0 ? 0.15 + (x.spend / max) * 0.75 : 0;
                  const picked = x.day === data.day;
                  return (
                    <Pressable
                      key={x.day}
                      onPress={() => setDay(x.day)}
                      style={styles.cell}
                      accessibilityRole="button"
                      accessibilityLabel={`${dayLabel(x.day)}: ${money(x.spend, 'SGD')}`}>
                      <View
                        style={[
                          styles.cellInner,
                          { backgroundColor: x.spend > 0 ? c.p2 : c.well, opacity: x.spend > 0 ? strength : 1 },
                          picked && { borderWidth: 2, borderColor: c.p1Ink },
                        ]}
                      />
                      <Text style={[styles.dayNumber, { color: x.future ? c.faint : strength > 0.55 ? c.onP2 : c.ink }]}>{x.n}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </Card>
            <View style={screenStyles.row2}>
              <Stat label="Daily avg" value={money(past.length ? Math.round(total / past.length) : 0, 'SGD')} />
              <Stat label="Busiest" value={busiest ? dayLabel(busiest.day) : '—'} />
              <Stat label="No-spend days" value={String(past.filter((x) => x.spend <= 0).length)} />
            </View>
            {data.day && (
              <Card>
                <Heading right={<Text style={{ color: c.muted }}>{money(data.spend[data.day] ?? 0, 'SGD')} spent</Text>}>{dayLabel(data.day)}</Heading>
                {data.dayRows.length ? data.dayRows.map((t) => <TxRow key={t.id} t={t} meta="time" />) : <Muted>Nothing on this day.</Muted>}
              </Card>
            )}
            <Line left="Spent so far this month" right={money(total, 'SGD')} />
          </>
        );
      }}
    </Screen>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row' },
  weekday: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '600', paddingBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, padding: 2, alignItems: 'center', justifyContent: 'center' },
  cellInner: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, margin: 2, borderRadius: 8 },
  dayNumber: { fontSize: 12, fontWeight: '500' },
});
