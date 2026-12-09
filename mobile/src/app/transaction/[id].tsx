import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { actOnTransaction, getTransaction } from '@/api/client';
import type { TransactionData } from '@/api/types';
import { Button, Choice, Field, FormError, Sheet, amountText, sgtInput, useSubmit } from '@/components/form';
import { Icon, iconFor } from '@/components/Icon';
import { Heading, Line, Muted, Screen } from '@/components/Screen';
import { TxForm } from '@/components/TxForm';
import { TxRow } from '@/components/TxRow';
import { Card } from '@/components/ui';
import { DIRECTION_LABEL, money, sgtShortDay, sgtTime } from '@/format';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

/** One transaction: what its web page shows, and the same changes. */
export default function Transaction() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const load = useLoad(`tx:${id}`, () => getTransaction(Number(id)));
  return <Screen {...load}>{(data) => <Body data={data} />}</Screen>;
}

function Body({ data }: { data: TransactionData }) {
  const c = useTheme();
  const { row, splits, refundOf, email, categories, accounts, spends } = data;
  const [editing, setEditing] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [paying, setPaying] = useState(false);
  const save = useSubmit();
  const quick = useSubmit();

  const incoming = row.direction === 'credit' || row.direction === 'refund';
  const sign = incoming ? '+' : row.direction === 'debit' ? '−' : '';
  const toCheck = !!row.needs_review && !row.confirmed_at;
  const currency = row.currency ?? 'SGD';
  // The row as it stands, in the form's fields: saving it unchanged is how it is confirmed.
  const current = {
    direction: row.direction ?? 'debit',
    amount: amountText(row.amount_minor, currency),
    counterparty: row.counterparty ?? '',
    when: sgtInput(row.occurred_at),
    categoryId: row.category_id,
    accountId: row.root_account_id,
    note: row.note ?? '',
    ignored: !!row.ignored,
  };
  const asFields = {
    direction: current.direction,
    amount: current.amount,
    currency,
    occurred_at: current.when.replace(' ', 'T'),
    counterparty: current.counterparty,
    category_id: current.categoryId ?? '',
    account_id: current.accountId ?? '',
    note: current.note,
    ignored: current.ignored,
  };

  return (
    <>
      <Card style={{ alignItems: 'center', padding: 20 }}>
        <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: c.well, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={iconFor(row.category_name, row.direction)} size={24} color={c.tile} />
        </View>
        <Text style={{ color: c.ink, fontSize: 18, fontWeight: '600', marginTop: 10, textAlign: 'center' }}>{row.counterparty ?? DIRECTION_LABEL[row.direction ?? ''] ?? 'Needs a look'}</Text>
        <Text style={{ color: incoming ? c.p1Ink : c.ink, fontSize: 32, fontWeight: '700', marginTop: 4, fontVariant: ['tabular-nums'] }}>
          {sign}
          {money(row.amount_minor, row.currency)}
        </Text>
        <Text style={{ color: c.muted, fontSize: 13, marginTop: 4 }}>
          {sgtShortDay(row.occurred_at)}, {sgtTime(row.occurred_at)}
        </Text>
        {toCheck && <Text style={{ color: c.p2Ink, fontSize: 12, marginTop: 8 }}>Trail wasn&apos;t sure about this one.</Text>}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, alignSelf: 'stretch' }}>
          {toCheck && row.amount_minor !== null && row.direction && (
            <View style={{ flex: 1 }}>
              <Button label="Looks right" busy={quick.busy} onPress={() => quick.submit(() => actOnTransaction(row.id, 'save', asFields))} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Button label="Edit" kind="plain" onPress={() => setEditing(true)} />
          </View>
        </View>
        <FormError message={quick.error} />
      </Card>

      <Card>
        <Heading>Details</Heading>
        <Line left="Type" right={DIRECTION_LABEL[row.direction ?? ''] ?? '—'} rightColor={c.muted} />
        <Line left="Category" right={row.category_name ?? 'Uncategorised'} rightColor={c.muted} />
        <Line left="Account" right={row.account_label ?? '—'} rightColor={c.muted} />
        <Line left="From" right={row.source === 'manual' ? 'Added by hand' : 'Bank email'} rightColor={c.muted} />
        {row.note ? <Line left="Note" sub={row.note} /> : null}
        {email?.kept && (
          <View style={{ marginTop: 8 }}>
            <Button small kind="plain" label="Original email" onPress={() => router.push({ pathname: '/email/[id]', params: { id: String(row.id) } })} />
          </View>
        )}
        {email && <Muted>{email.kept ? `Original email kept${email.purgeAfter ? ` until ${sgtShortDay(email.purgeAfter)}` : ''}.` : 'The original email has been deleted, 90 days after you confirmed this.'}</Muted>}
      </Card>

      {row.direction === 'debit' && row.amount_minor !== null && (
        <Card>
          <Heading right={<Button small kind="plain" label="Split" onPress={() => setSplitting(true)} />}>Split</Heading>
          {splits.length === 0 && <Muted>One payment, several categories: like groceries and a gift on one receipt.</Muted>}
          {splits.map((s) => (
            <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Line left={s.category_name ?? 'Uncategorised'} right={money(s.amount_minor, currency)} />
              </View>
              <Button small kind="danger" label="Remove" onPress={() => quick.submit(() => actOnTransaction(row.id, 'deleteSplit', { id: s.id }))} />
            </View>
          ))}
        </Card>
      )}

      {refundOf ? (
        <Card>
          <Heading>Paid back for</Heading>
          <TxRow t={refundOf} />
        </Card>
      ) : (
        spends.length > 0 && (
          <Card>
            <Heading right={<Button small kind="plain" label="Choose" onPress={() => setPaying(true)} />}>Paying back a spend?</Heading>
            <Muted>Tie this to what it paid back, so the spend counts as less.</Muted>
          </Card>
        )
      )}

      <Sheet visible={editing} title="Edit" onClose={() => setEditing(false)}>
        <TxForm
          mode="edit"
          initial={current}
          currency={currency}
          categories={categories}
          accounts={accounts}
          busy={save.busy}
          error={save.error}
          onSubmit={async (fields) => {
            if (await save.submit(() => actOnTransaction(row.id, 'save', fields))) setEditing(false);
          }}
        />
      </Sheet>
      <SplitSheet data={data} visible={splitting} onClose={() => setSplitting(false)} />
      <PaidBackSheet data={data} visible={paying} onClose={() => setPaying(false)} />
    </>
  );
}

function SplitSheet({ data, visible, onClose }: { data: TransactionData; visible: boolean; onClose(): void }) {
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<number | null>(null);
  const { busy, error, submit } = useSubmit();
  return (
    <Sheet visible={visible} title="Split off a part" onClose={onClose}>
      <Field label={`Amount (${data.row.currency ?? 'SGD'})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="12.50" />
      <Choice
        label="Category"
        options={[{ value: null as number | null, label: 'None' }, ...data.categories.filter((c) => c.kind !== 'income').map((c) => ({ value: c.id as number | null, label: c.name }))]}
        value={category}
        onChange={setCategory}
      />
      <FormError message={error} />
      <Button
        label="Split off"
        busy={busy}
        onPress={async () => {
          if (await submit(() => actOnTransaction(data.row.id, 'addSplit', { amount, category_id: category ?? '' }))) {
            setAmount('');
            onClose();
          }
        }}
      />
    </Sheet>
  );
}

function PaidBackSheet({ data, visible, onClose }: { data: TransactionData; visible: boolean; onClose(): void }) {
  const { busy, error, submit } = useSubmit();
  return (
    <Sheet visible={visible} title="What did it pay back?" onClose={onClose}>
      <FormError message={error} />
      {data.spends.map((s) => (
        <Line
          key={s.id}
          left={s.counterparty ?? 'Spend'}
          sub={sgtShortDay(s.occurred_at)}
          right={money(s.amount_minor, s.currency)}
          onPress={busy ? undefined : async () => {
            if (await submit(() => actOnTransaction(data.row.id, 'paidBack', { spend: s.id }))) onClose();
          }}
        />
      ))}
    </Sheet>
  );
}
