import { useState } from 'react';
import { View } from 'react-native';

import type { Fields } from '@/api/client';
import type { AccountChoice, Category, Direction } from '@/api/types';

import { Button, Choice, Field, FormError, Toggle, sgtField } from './form';

export interface TxValues {
  direction: Direction;
  amount: string;
  counterparty: string;
  when: string;
  categoryId: number | null;
  accountId: number | null;
  note: string;
  ignored: boolean;
}

const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'debit', label: 'Spent' },
  { value: 'credit', label: 'Received' },
  { value: 'refund', label: 'Refund' },
  { value: 'transfer', label: 'Transfer' },
];

/** Categories that suit the direction, as the web form offers them. */
function fits(c: Category, d: Direction): boolean {
  if (c.kind === 'both') return true;
  if (d === 'debit') return c.kind === 'spend';
  if (d === 'credit') return c.kind === 'income';
  return true;
}

/**
 * The fields of the web's transaction form (src/lib/components/TxForm.svelte), for adding by
 * hand or editing. On "add" a transfer moves money between two of your accounts.
 */
export function TxForm({
  mode,
  initial,
  currency,
  categories,
  accounts,
  busy,
  error,
  onSubmit,
}: {
  mode: 'add' | 'edit';
  initial: TxValues;
  currency: string;
  categories: Category[];
  accounts: AccountChoice[];
  busy: boolean;
  error: string | null;
  onSubmit(fields: Fields): void;
}) {
  const [v, setV] = useState(initial);
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [remember, setRemember] = useState(false);
  const set = <K extends keyof TxValues>(k: K) => (x: TxValues[K]) => setV((o) => ({ ...o, [k]: x }));
  const moving = mode === 'add' && v.direction === 'transfer';
  const accountOptions = [{ value: null as number | null, label: 'None' }, ...accounts.map((a) => ({ value: a.id as number | null, label: a.label }))];
  const shown = categories.filter((c) => fits(c, v.direction) || c.id === v.categoryId);

  const send = () => {
    const fields: Fields = {
      direction: v.direction,
      amount: v.amount.trim(),
      currency,
      occurred_at: sgtField(v.when),
      counterparty: v.counterparty,
      category_id: v.categoryId ?? '',
      note: v.note,
      ignored: v.ignored,
    };
    if (moving) Object.assign(fields, { from_account: from ?? '', to_account: to ?? '' });
    else Object.assign(fields, { account_id: v.accountId ?? '', remember: mode === 'edit' && remember });
    onSubmit(fields);
  };

  return (
    <View>
      <Choice options={DIRECTIONS} value={v.direction} onChange={set('direction')} />
      <Field label={`Amount (${currency})`} value={v.amount} onChangeText={set('amount')} placeholder="12.50" keyboardType="decimal-pad" autoFocus={mode === 'add'} />
      {!moving && <Field label={v.direction === 'credit' ? 'From' : 'Where'} value={v.counterparty} onChangeText={set('counterparty')} placeholder="Shop or person" />}
      <Field label="When (Singapore time)" value={v.when} onChangeText={set('when')} placeholder="2026-12-09 13:45" />
      {moving ? (
        <>
          <Choice label="From account" options={accountOptions} value={from} onChange={setFrom} />
          <Choice label="To account" options={accountOptions} value={to} onChange={setTo} />
        </>
      ) : (
        <>
          <Choice label="Category" options={[{ value: null as number | null, label: 'None' }, ...shown.map((c) => ({ value: c.id as number | null, label: c.name }))]} value={v.categoryId} onChange={set('categoryId')} />
          {accounts.length > 0 && <Choice label="Account" options={accountOptions} value={v.accountId} onChange={set('accountId')} />}
        </>
      )}
      <Field label="Note" value={v.note} onChangeText={set('note')} multiline />
      {mode === 'edit' && (
        <>
          <Toggle label="Leave out of totals" value={v.ignored} onChange={set('ignored')} />
          {v.categoryId !== null && v.counterparty.trim().length >= 3 && (
            <Toggle label={`Always file "${v.counterparty.trim()}" here`} sub="Future emails from this name get this category." value={remember} onChange={setRemember} />
          )}
        </>
      )}
      <FormError message={error} />
      <View style={{ marginTop: 12 }}>
        <Button label={mode === 'add' ? (moving ? 'Move money' : 'Add') : 'Save'} onPress={send} busy={busy} />
      </View>
    </View>
  );
}
