import { router } from 'expo-router';

import { act, getScreen } from '@/api/client';
import { sgtInput, useSubmit } from '@/components/form';
import { Screen } from '@/components/Screen';
import { TxForm } from '@/components/TxForm';
import { Card } from '@/components/ui';
import { useLoad } from '@/use-load';

/** Adding a transaction by hand: cash, or anything no email covers. */
export default function Add() {
  const load = useLoad('add', () => getScreen('add'));
  const { busy, error, submit } = useSubmit();

  return (
    <Screen {...load}>
      {(data) => (
        <Card>
          <TxForm
            mode="add"
            currency="SGD"
            categories={data.categories}
            accounts={data.accounts}
            busy={busy}
            error={error}
            initial={{ direction: 'debit', amount: '', counterparty: '', when: sgtInput(), categoryId: null, accountId: null, note: '', ignored: false }}
            onSubmit={async (fields) => {
              if (await submit(() => act('add', 'save', fields))) router.back();
            }}
          />
        </Card>
      )}
    </Screen>
  );
}
