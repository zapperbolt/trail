import { useState } from 'react';
import { View } from 'react-native';

import { act, getScreen } from '@/api/client';
import type { AccountsData } from '@/api/types';
import { Button, Choice, Field, FormError, Sheet, amountText, confirmed, useSubmit } from '@/components/form';
import { Heading, Line, Muted, Screen, Stat, screenStyles } from '@/components/Screen';
import { Card } from '@/components/ui';
import { money, sgtShortDay } from '@/format';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

type Kind = 'bank' | 'savings' | 'credit';
const KINDS: { value: Kind; label: string }[] = [
  { value: 'bank', label: 'Bank' },
  { value: 'savings', label: 'Savings' },
  { value: 'credit', label: 'Credit card' },
];
type Account = AccountsData['accounts'][number];
const kindOf = (a: Account): Kind => (a.savings ? 'savings' : a.kind === 'credit' ? 'credit' : 'bank');

export default function Accounts() {
  const c = useTheme();
  const load = useLoad('accounts', () => getScreen('accounts'));
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);

  return (
    <Screen {...load}>
      {(data) => {
        const open = data.accounts.find((x) => x.id === editing);
        return (
          <>
            <View style={screenStyles.row2}>
              <Stat label="You have about" value={data.total === null ? '—' : money(data.total, 'SGD')} />
              <Stat label="Saved" value={money(data.savings, 'SGD')} />
            </View>
            <View style={screenStyles.row2}>
              <Stat label="In this month" value={money(data.monthIn, 'SGD')} color={c.p1Ink} />
              <Stat label="Out this month" value={money(data.monthOut, 'SGD')} />
            </View>
            {data.monthEnd !== null && <Line left="At month end, about" right={money(data.monthEnd, 'SGD')} />}

            {data.accounts.length === 0 && (
              <Card>
                <Muted>No accounts yet. They appear once a bank alert names one, or you add one.</Muted>
              </Card>
            )}
            {data.accounts.map((a) => (
              <Card key={a.id}>
                <Heading right={<Button small kind="plain" label="Edit" onPress={() => setEditing(a.id)} />}>{a.label}</Heading>
                <Muted>
                  {a.number} · {KINDS.find((k) => k.value === kindOf(a))?.label}
                  {a.cards.length ? ` · cards ${a.cards.map((x) => `•${x.last4}`).join(', ')}` : ''}
                </Muted>
                {a.balance === null ? (
                  <Muted>No balance yet. Tap Edit to set one.</Muted>
                ) : (
                  <Line left="Balance" right={money(a.balance, 'SGD')} sub={a.balanceAt ? `From ${sgtShortDay(a.balanceAt)}, plus activity since` : undefined} />
                )}
                <Line left="This month" right={`+${money(a.monthIn, 'SGD', false)} / −${money(a.monthOut, 'SGD', false)}`} sub={`${a.count} ${a.count === 1 ? 'transaction' : 'transactions'}`} />
              </Card>
            ))}
            <Button label="Add an account" kind="plain" onPress={() => setAdding(true)} />
            <AddSheet data={data} visible={adding} onClose={() => setAdding(false)} />
            {open && <EditSheet key={open.id} account={open} onClose={() => setEditing(null)} />}
          </>
        );
      }}
    </Screen>
  );
}

function AddSheet({ data, visible, onClose }: { data: AccountsData; visible: boolean; onClose(): void }) {
  const [bank, setBank] = useState<string>(data.banks[0]?.key ?? '');
  const [last4, setLast4] = useState('');
  const [nickname, setNickname] = useState('');
  const [kind, setKind] = useState<Kind>('bank');
  const { busy, error, submit } = useSubmit();
  return (
    <Sheet visible={visible} title="Add an account" onClose={onClose}>
      <Choice label="Bank" options={data.banks.map((b) => ({ value: b.key, label: b.name }))} value={bank} onChange={setBank} />
      <Field label="Last 4 digits" value={last4} onChangeText={setLast4} keyboardType="number-pad" placeholder="1234" />
      <Field label="Name (optional)" value={nickname} onChangeText={setNickname} placeholder="Daily spending" />
      <Choice label="Type" options={KINDS} value={kind} onChange={setKind} />
      <FormError message={error} />
      <Button
        label="Add"
        busy={busy}
        onPress={async () => {
          if (await submit(() => act('accounts', 'add', { bank, last4, nickname, kind }))) {
            setLast4('');
            setNickname('');
            onClose();
          }
        }}
      />
    </Sheet>
  );
}

/** Name, type, balance and cards of one account: each saved on its own, as on the web. */
function EditSheet({ account: a, onClose }: { account: Account; onClose(): void }) {
  const [nickname, setNickname] = useState(a.nickname ?? '');
  const [kind, setKind] = useState<Kind>(kindOf(a));
  const [balance, setBalance] = useState(amountText(a.balance));
  const [card, setCard] = useState('');
  const save = useSubmit();
  const bal = useSubmit();
  const cards = useSubmit();
  const remove = useSubmit();
  return (
    <Sheet visible title={a.label} onClose={onClose}>
      <Field label="Name" value={nickname} onChangeText={setNickname} placeholder={a.number} />
      <Choice label="Type" options={KINDS} value={kind} onChange={setKind} />
      <FormError message={save.error} />
      <Button label="Save name and type" busy={save.busy} onPress={() => save.submit(() => act('accounts', 'save', { id: a.id, nickname, kind }))} />

      <View style={{ height: 24 }} />
      <Field label="Balance now (SGD)" value={balance} onChangeText={setBalance} keyboardType="decimal-pad" placeholder="Leave empty for none" />
      <Muted>What your banking app shows today. Trail adds what happens after.</Muted>
      <FormError message={bal.error} />
      <View style={{ marginTop: 8 }}>
        <Button label="Set balance" kind="plain" busy={bal.busy} onPress={() => bal.submit(() => act('accounts', 'balance', { id: a.id, amount: balance }))} />
      </View>

      <View style={{ height: 24 }} />
      <Heading>Cards</Heading>
      {a.cards.length === 0 && <Muted>Cards that pay from this account, so their alerts land here.</Muted>}
      {a.cards.map((x) => (
        <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Line left={`Card •${x.last4}`} />
          </View>
          <Button
            small
            kind="danger"
            label="Remove"
            busy={cards.busy}
            onPress={async () => (await confirmed(`Remove card •${x.last4} from this account?`, 'Remove')) && cards.submit(() => act('accounts', 'unlink', { id: x.id }))}
          />
        </View>
      ))}
      <Field label="Add a card: last 4 digits" value={card} onChangeText={setCard} keyboardType="number-pad" placeholder="5678" />
      <FormError message={cards.error} />
      <Button
        label="Add card"
        kind="plain"
        busy={cards.busy}
        onPress={async () => {
          if (await cards.submit(() => act('accounts', 'addCard', { id: a.id, last4: card }))) setCard('');
        }}
      />

      {a.count === 0 && a.cards.length === 0 && (
        <>
          <View style={{ height: 24 }} />
          <FormError message={remove.error} />
          <Button
            label="Delete this account"
            kind="danger"
            busy={remove.busy}
            onPress={async () => {
              if ((await confirmed(`Delete ${a.label}?`)) && (await remove.submit(() => act('accounts', 'remove', { id: a.id })))) onClose();
            }}
          />
        </>
      )}
    </Sheet>
  );
}
