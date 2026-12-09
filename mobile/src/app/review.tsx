import { useState } from 'react';
import { Text, View } from 'react-native';

import { act, getScreen } from '@/api/client';
import type { Category, SortGroup } from '@/api/types';
import { Button, Choice, FormError, useSubmit } from '@/components/form';
import { Heading, Line, Muted, Screen } from '@/components/Screen';
import { TxRow } from '@/components/TxRow';
import { Card } from '@/components/ui';
import { money } from '@/format';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

const KIND = { transfer: 'Move between your accounts', refund: 'Refund for a spend', double: 'Possible double charge' } as const;
const AGREE = { transfer: 'Yes, a transfer', refund: 'Yes, a refund', double: 'Yes, leave out the second' } as const;

function reasons(raw: string | null): string {
  try {
    return raw ? (JSON.parse(raw) as string[]).join(' · ') : '';
  } catch {
    return '';
  }
}

export default function Review() {
  const c = useTheme();
  const load = useLoad('review', () => getScreen('review'));
  const pair = useSubmit();

  return (
    <Screen {...load}>
      {(data) => (
        <>
          <Card>
            <Heading>Unsure emails</Heading>
            {data.rows.length === 0 ? <Muted>All clear.</Muted> : <Muted>Tap one to check it, fix anything wrong, and confirm.</Muted>}
            <Reread ids={data.rows.filter((r) => r.source === 'email').map((r) => r.id)} />
            {data.rows.map((t) => (
              <View key={t.id}>
                <TxRow t={t} />
                {reasons(t.review_reasons) ? <Text style={{ color: c.p2Ink, fontSize: 12, marginTop: -6, marginBottom: 6 }}>{reasons(t.review_reasons)}</Text> : null}
              </View>
            ))}
          </Card>

          <Card>
            <Heading>Matches</Heading>
            {data.matches.length === 0 && <Muted>No transfers, refunds or double charges to match.</Muted>}
            <FormError message={pair.error} />
            {data.matches.map((m) => {
              const fields = { kind: m.kind, a: m.a.id, b: m.b.id };
              return (
                <View key={`${m.kind}:${m.a.id}:${m.b.id}`} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 6, marginTop: 4 }}>
                  <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600' }}>{KIND[m.kind]}</Text>
                  <TxRow t={m.a} />
                  <TxRow t={m.b} />
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                    <Button small label={AGREE[m.kind]} busy={pair.busy} onPress={() => pair.submit(() => act('review', 'confirmMatch', fields))} />
                    <Button small kind="plain" label="Not a match" busy={pair.busy} onPress={() => pair.submit(() => act('review', 'dismissMatch', fields))} />
                  </View>
                </View>
              );
            })}
          </Card>

          <Card>
            <Heading>No category</Heading>
            {data.sort.groups.length + data.sort.income.length === 0 ? <Muted>Everything has a category.</Muted> : <Muted>Pick one, and every payment with this name gets it, now and later.</Muted>}
            {data.sort.groups.length > 0 && <Guess />}
            {/* The key carries the guess, so a fresh guess from the AI is picked when it arrives. */}
            {data.sort.groups.map((g) => (
              <SortRow key={`${g.key}:${g.guess}`} group={g} categories={data.sort.categories} />
            ))}
            {data.sort.income.map((g) => (
              <SortRow key={`${g.key}:${g.guess}`} group={g} categories={data.sort.incomeCategories} />
            ))}
            {data.sort.more > 0 && <Muted>And {data.sort.more} more after these.</Muted>}
          </Card>
        </>
      )}
    </Screen>
  );
}

/**
 * Reads each unsure email again with the current reader, one small request per email as the
 * website does. Your own corrections are kept; anything not found in the email stays unsure.
 */
function Reread({ ids }: { ids: number[] }) {
  const [progress, setProgress] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  if (ids.length === 0) return null;
  return (
    <View style={{ marginVertical: 8 }}>
      <Button
        small
        kind="plain"
        label={busy && progress ? progress : `Re-read ${ids.length}`}
        busy={busy}
        onPress={() =>
          submit(async () => {
            for (const [i, id] of ids.entries()) {
              setProgress(`Re-reading ${i + 1} of ${ids.length}…`);
              // One that cannot be read again (its email is gone) does not stop the rest.
              await act('review', 'reread', { id }).catch(() => {});
            }
            setProgress(null);
          })
        }
      />
      <FormError message={error} />
    </View>
  );
}

/** Asks the AI for a category for each name; a guess is only picked for you, never saved. */
function Guess() {
  const [said, setSaid] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  return (
    <View style={{ marginVertical: 8 }}>
      <Button
        small
        kind="plain"
        label={busy ? 'Guessing…' : 'Guess categories with AI'}
        busy={busy}
        onPress={() =>
          submit(async () => {
            const r = await act<{ guessed: number; asked: number }>('review', 'sortGuess');
            setSaid(r.asked === 0 ? 'Every name here has been tried already.' : `Guessed ${r.guessed} of ${r.asked} names.`);
          })
        }
      />
      {said && <Muted>{said}</Muted>}
      <FormError message={error} />
    </View>
  );
}

function SortRow({ group: g, categories }: { group: SortGroup; categories: Category[] }) {
  const c = useTheme();
  const [pick, setPick] = useState<number | null>(g.guess);
  const [open, setOpen] = useState(false);
  const { busy, error, submit } = useSubmit();
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingTop: 2 }}>
      <Line left={g.name} sub={`${g.count} ${g.count === 1 ? 'payment' : 'payments'}${g.guess ? ' · a guess is picked' : ''}`} right={money(g.total, 'SGD')} onPress={() => setOpen((o) => !o)} />
      {open && (
        <View style={{ paddingBottom: 10 }}>
          <Choice options={categories.map((x) => ({ value: x.id as number | null, label: x.name }))} value={pick} onChange={setPick} />
          <FormError message={error} />
          <Button small label="File them here" disabled={pick === null} busy={busy} onPress={() => submit(() => act('review', 'sortSave', { pattern: [g.pattern], category_id: [pick ?? ''] }))} />
        </View>
      )}
    </View>
  );
}
