import { useState } from 'react';
import { View } from 'react-native';

import { act, getScreen } from '@/api/client';
import { Button, Choice, Field, FormError, Sheet, confirmed, useSubmit } from '@/components/form';
import { Heading, Line, Muted, Screen, Stat, screenStyles } from '@/components/Screen';
import { Card } from '@/components/ui';
import { money, sgtShortDay } from '@/format';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

type Cadence = 'weekly' | 'monthly' | 'yearly';
const CADENCE: Record<Cadence, string> = { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
const due = (n: number) => (n === 0 ? 'Due about now' : n === 1 ? 'Tomorrow' : `In ${n} days`);

export default function Subscriptions() {
  const c = useTheme();
  const load = useLoad('subscriptions', () => getScreen('subscriptions'));
  const [adding, setAdding] = useState(false);
  const change = useSubmit();

  return (
    <Screen {...load}>
      {(data) => (
        <>
          <View style={screenStyles.row2}>
            <Stat label="Every month" value={money(data.monthly, 'SGD')} />
            <Stat label="Over a year" value={money(data.yearly, 'SGD')} />
          </View>
          <View style={screenStyles.row2}>
            <Stat label="Next 30 days" value={money(data.next30, 'SGD')} />
            <Stat label="Price rises" value={String(data.hikes)} color={data.hikes ? c.warn : undefined} />
          </View>
          <Card>
            <Heading right={<Button small kind="plain" label="Add" onPress={() => setAdding(true)} />}>Coming up</Heading>
            {data.items.length === 0 && <Muted>None yet. A charge shows here after it repeats on a steady rhythm: three months in a row, or four weeks.</Muted>}
            <FormError message={change.error} />
            {data.items.map((r) => (
              <View key={r.key}>
                <Line
                  left={r.hike ? `${r.name}  ↑${r.hike.pct}%` : r.name}
                  sub={`${due(r.inDays)} · ${r.manualId ? '' : 'around '}${sgtShortDay(r.next)} · ${CADENCE[r.cadence]} · ${r.manualId ? 'added by you' : `${r.count} ${r.count === 1 ? 'charge' : 'charges'}`}${r.hike ? ` · was ${money(r.hike.from, 'SGD')}` : ''}`}
                  right={money(r.amount, 'SGD')}
                  rightColor={r.hike ? c.warn : undefined}
                />
                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: -4, marginBottom: 6 }}>
                  {r.manualId ? (
                    <Button
                      small
                      kind="danger"
                      label="Remove"
                      busy={change.busy}
                      onPress={async () => (await confirmed(`Remove "${r.name}"?`, 'Remove')) && change.submit(() => act('subscriptions', 'remove', { id: r.manualId! }))}
                    />
                  ) : (
                    <Button small kind="plain" label="Not a subscription" busy={change.busy} onPress={() => change.submit(() => act('subscriptions', 'hide', { name: r.name, key: r.key }))} />
                  )}
                </View>
              </View>
            ))}
            {data.items.some((r) => !r.manualId) && <Muted>Dates are estimates.</Muted>}
          </Card>
          {data.hidden.length > 0 && (
            <Card>
              <Heading>Hidden</Heading>
              {data.hidden.map((h) => (
                <View key={h.key} style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Line left={h.name} />
                  </View>
                  <Button small kind="plain" label="Show again" busy={change.busy} onPress={() => change.submit(() => act('subscriptions', 'unhide', { key: h.key }))} />
                </View>
              ))}
            </Card>
          )}
          <AddSheet visible={adding} onClose={() => setAdding(false)} />
        </>
      )}
    </Screen>
  );
}

function AddSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cadence, setCadence] = useState<Cadence>('monthly');
  const [date, setDate] = useState('');
  const { busy, error, submit } = useSubmit();
  return (
    <Sheet visible={visible} title="Add a subscription" onClose={onClose}>
      <Muted>For one Trail cannot see, like a charge paid in cash or from a card it doesn&apos;t get alerts for.</Muted>
      <View style={{ height: 12 }} />
      <Field label="Name" value={name} onChangeText={setName} placeholder="Netflix" />
      <Field label="Amount (SGD)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="12.50" />
      <Choice label="How often" options={(Object.keys(CADENCE) as Cadence[]).map((k) => ({ value: k, label: CADENCE[k] }))} value={cadence} onChange={setCadence} />
      <Field label="A day it is charged" value={date} onChangeText={setDate} placeholder="2026-12-15" />
      <FormError message={error} />
      <Button
        label="Add"
        busy={busy}
        onPress={async () => {
          if (await submit(() => act('subscriptions', 'add', { name, amount, cadence, date: date.trim() }))) {
            setName('');
            setAmount('');
            setDate('');
            onClose();
          }
        }}
      />
    </Sheet>
  );
}
