import { useEffect, useState } from 'react';
import { ActivityIndicator, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getActivity } from '@/api/client';
import type { ActivityData, ActivityFilters } from '@/api/types';
import { Button, Choice, Field, FormError, Sheet, useSubmit } from '@/components/form';
import { Icon } from '@/components/Icon';
import { MonthNav } from '@/components/MonthNav';
import { TxRow } from '@/components/TxRow';
import { DemoNote, Problem } from '@/components/ui';
import { shareExport } from '@/export';
import { dayLabel, money, sgtDay } from '@/format';
import { useMonth } from '@/month';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

type Row = ActivityData['rows'][number];
/** The filters behind the Filters button: everything but month, search and in/out. */
type More = Pick<ActivityFilters, 'cat' | 'acc' | 'min' | 'max' | 'from' | 'to'>;

/** What counts, as on the web: SGD rows in totals (not a copy still to check), with refunds taking away from spending. */
const counts = (r: Row) => !r.ignored && !(r.possible_dup_of !== null && !r.confirmed_at) && r.currency === 'SGD' && r.amount_minor !== null;

/** Rows arrive newest first; this keeps that order and puts each under its Singapore day, with the day's net. */
function byDay(rows: Row[]) {
  const days: { day: string; data: Row[]; net: number }[] = [];
  for (const r of rows) {
    const day = sgtDay(r.occurred_at);
    let last = days[days.length - 1];
    if (last?.day !== day) days.push((last = { day, data: [], net: 0 }));
    last.data.push(r);
    if (counts(r)) last.net += r.direction === 'credit' || r.direction === 'refund' ? r.amount_minor! : r.direction === 'debit' ? -r.amount_minor! : 0;
  }
  return days.map((d) => ({ title: dayLabel(d.day), net: d.net, data: d.data }));
}

function totals(rows: Row[]) {
  let inn = 0;
  let out = 0;
  for (const r of rows) {
    if (!counts(r)) continue;
    if (r.direction === 'credit') inn += r.amount_minor!;
    else if (r.direction === 'debit') out += r.amount_minor!;
    else if (r.direction === 'refund') out -= r.amount_minor!;
  }
  return { inn, out };
}

export default function Activity() {
  const c = useTheme();
  const { month } = useMonth();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [flow, setFlow] = useState<'all' | 'in' | 'out'>('all');
  const [more, setMore] = useState<More>({});
  const [filtering, setFiltering] = useState(false);
  const csv = useSubmit();
  // Search once typing pauses, not on every letter.
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const filters: ActivityFilters = { m: month, q: q || undefined, f: flow === 'all' ? undefined : flow, ...more };
  const { data, error, refreshing, refresh } = useLoad(`activity:${JSON.stringify(filters)}`, () => getActivity(filters));
  const sum = data ? totals(data.rows) : null;
  const anyMore = Object.values(more).some(Boolean);

  return (
    <SafeAreaView edges={['top']} style={[styles.page, { backgroundColor: c.page }]}>
      <SectionList
        sections={data ? byDay(data.rows) : []}
        keyExtractor={(t) => String(t.id)}
        contentContainerStyle={styles.content}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        refreshing={refreshing}
        onRefresh={refresh}
        ListHeaderComponent={
          <View style={styles.header}>
            <DemoNote />
            {data &&
              (data.scope === 'month' ? (
                <MonthNav month={data.month} label={data.label} />
              ) : (
                <View style={styles.scope}>
                  <Text style={[styles.title, { color: c.ink }]}>Activity</Text>
                  <Text style={{ color: c.muted }}>{data.scope === 'all' ? 'All time' : `${data.from || 'Start'} to ${data.to || 'today'}`}</Text>
                </View>
              ))}
            <View style={styles.searchRow}>
              <View style={[styles.search, { backgroundColor: c.card, borderColor: c.line }]}>
                <Icon name="search" size={18} color={c.muted} />
                <TextInput
                  value={typed}
                  onChangeText={setTyped}
                  style={[styles.input, { color: c.ink }]}
                  placeholder="Search merchant or note"
                  placeholderTextColor={c.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  clearButtonMode="while-editing"
                  accessibilityLabel="Search"
                />
              </View>
              <Button small kind={anyMore ? 'primary' : 'plain'} label="Filters" onPress={() => setFiltering(true)} />
            </View>
            <Choice
              options={[
                { value: 'all', label: 'All' },
                { value: 'in', label: 'Income' },
                { value: 'out', label: 'Expense' },
              ]}
              value={flow}
              onChange={setFlow}
            />
            {data && sum && (
              <View style={styles.summary}>
                <Text style={{ color: c.muted, fontSize: 13, flex: 1 }}>
                  {data.rows.length}
                  {data.capped ? '+' : ''} {data.rows.length === 1 ? 'transaction' : 'transactions'} · in <Text style={{ color: c.p1Ink }}>{money(sum.inn, 'SGD')}</Text> · out{' '}
                  <Text style={{ color: c.ink }}>{money(sum.out, 'SGD')}</Text>
                </Text>
                <Button small kind="plain" label="CSV" busy={csv.busy} onPress={() => csv.submit(() => shareExport('/export', filters as Record<string, string | undefined>))} />
              </View>
            )}
            <FormError message={csv.error} />
            {data?.capped && <Text style={{ color: c.muted, fontSize: 12 }}>Showing the newest {data.rows.length}. Narrow the filters to see older ones.</Text>}
            {!data && !error && <ActivityIndicator style={styles.loading} color={c.muted} />}
            {error && <Problem message={error} />}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.dayRow}>
            <Text style={[styles.day, { color: c.muted }]}>{section.title}</Text>
            <Text style={[styles.day, { color: section.net > 0 ? c.p1Ink : c.muted }]}>
              {section.net > 0 ? '+' : ''}
              {money(section.net, 'SGD', false)}
            </Text>
          </View>
        )}
        renderItem={({ item, index, section }) => (
          <View
            style={[
              styles.item,
              { backgroundColor: c.card, borderColor: c.line },
              index === 0 && styles.first,
              index === section.data.length - 1 && styles.last,
              index > 0 && { borderTopWidth: 1, borderTopColor: c.line },
            ]}>
            <TxRow t={item} meta="time" />
          </View>
        )}
        ListEmptyComponent={data ? <Text style={[styles.empty, { color: c.muted }]}>{data.filtered ? 'Nothing matches these filters.' : 'No transactions here yet.'}</Text> : undefined}
      />
      {filtering && data && <FilterSheet data={data} more={more} onApply={setMore} onClose={() => setFiltering(false)} />}
    </SafeAreaView>
  );
}

function FilterSheet({ data, more, onApply, onClose }: { data: ActivityData; more: More; onApply(m: More): void; onClose(): void }) {
  const [draft, setDraft] = useState<More>(more);
  const set = (k: keyof More) => (v: string | null) => setDraft((d) => ({ ...d, [k]: v || undefined }));
  return (
    <Sheet visible title="Filters" onClose={onClose}>
      <Choice
        label="Category"
        options={[{ value: '', label: 'Any' }, { value: 'none', label: 'Uncategorised' }, ...data.categories.map((x) => ({ value: String(x.id), label: x.name }))]}
        value={draft.cat ?? ''}
        onChange={set('cat')}
      />
      <Choice
        label="Account"
        options={[{ value: '', label: 'Any' }, ...data.accounts.map((a) => ({ value: String(a.id), label: a.nickname ?? `${a.institution.toUpperCase()} •${a.last4}` }))]}
        value={draft.acc ?? ''}
        onChange={set('acc')}
      />
      <View style={styles.pair}>
        <View style={styles.grow}>
          <Field label="Min amount" value={draft.min ?? ''} onChangeText={set('min')} keyboardType="decimal-pad" placeholder="Any" />
        </View>
        <View style={styles.grow}>
          <Field label="Max amount" value={draft.max ?? ''} onChangeText={set('max')} keyboardType="decimal-pad" placeholder="Any" />
        </View>
      </View>
      <View style={styles.pair}>
        <View style={styles.grow}>
          <Field label="From" value={draft.from ?? ''} onChangeText={set('from')} placeholder="2026-01-01" />
        </View>
        <View style={styles.grow}>
          <Field label="To" value={draft.to ?? ''} onChangeText={set('to')} placeholder="2026-12-31" />
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <Button
          label="Apply"
          onPress={() => {
            onApply(draft);
            onClose();
          }}
        />
        <Button
          label="Clear"
          kind="plain"
          onPress={() => {
            onApply({});
            onClose();
          }}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, maxWidth: 560, width: '100%', alignSelf: 'center' },
  header: { gap: 12 },
  scope: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  title: { fontSize: 22, fontWeight: '700' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  input: { flex: 1, fontSize: 16, paddingVertical: 10 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  loading: { marginTop: 32 },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16, marginBottom: 6, marginHorizontal: 4 },
  day: { fontSize: 12, fontWeight: '600' },
  item: { paddingHorizontal: 14, borderLeftWidth: 1, borderRightWidth: 1 },
  first: { borderTopWidth: 1, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  last: { borderBottomWidth: 1, borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  empty: { fontSize: 14, textAlign: 'center', paddingVertical: 32 },
  pair: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1 },
});
