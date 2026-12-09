import { useState } from 'react';
import { Text, View } from 'react-native';

import { act, getScreen } from '@/api/client';
import type { BudgetsData } from '@/api/types';
import { Button, Choice, Field, FormError, Sheet, amountText, confirmed, useSubmit } from '@/components/form';
import { MonthNav } from '@/components/MonthNav';
import { Heading, Line, Muted, Screen, Stat, screenStyles } from '@/components/Screen';
import { Bar, Card } from '@/components/ui';
import { money } from '@/format';
import { useMonth } from '@/month';
import { levelFill, useTheme } from '@/theme';
import { useLoad } from '@/use-load';

const byDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

/** What is being edited: the whole month, one category, a new goal, or money into a goal. */
type Editing = { kind: 'overall' } | { kind: 'category'; id: number; name: string; budget: number | null } | { kind: 'goal' } | { kind: 'save'; id: number; name: string } | null;

export default function Budgets() {
  const { month } = useMonth();
  const load = useLoad(`budgets:${month ?? ''}`, () => getScreen('budgets', { m: month }));
  const [editing, setEditing] = useState<Editing>(null);

  return (
    <Screen {...load}>
      {(data) => (
        <>
          <Body data={data} edit={setEditing} />
          <AmountSheet editing={editing} data={data} onClose={() => setEditing(null)} />
          <GoalSheet visible={editing?.kind === 'goal'} onClose={() => setEditing(null)} />
        </>
      )}
    </Screen>
  );
}

function Body({ data, edit }: { data: BudgetsData; edit(e: Editing): void }) {
  const c = useTheme();
  const left = data.overall ? data.overall - data.spent : 0;
  const remove = useSubmit();
  return (
    <>
      <MonthNav month={data.month} label={data.label} />
      <Card>
        <Heading right={<Button small kind="plain" label={data.overall ? 'Change' : 'Set'} onPress={() => edit({ kind: 'overall' })} />}>Monthly budget</Heading>
        {data.overall && data.level ? (
          <>
            <Line left={money(data.spent, 'SGD')} right={`of ${money(data.overall, 'SGD')} · ${data.level.pct}%`} />
            <Bar fraction={data.level.pct / 100} color={levelFill(c, data.level.level)} />
            <View style={[screenStyles.row2, { marginTop: 12 }]}>
              <Stat label={left >= 0 ? 'Left' : 'Over by'} value={money(Math.abs(left), 'SGD')} color={left < 0 ? c.bad : undefined} />
              {data.state === 'current' && <Stat label="On track for" value={money(data.forecast, 'SGD')} color={data.forecast > data.overall ? c.warn : undefined} />}
            </View>
          </>
        ) : (
          <>
            <Muted>No monthly budget set.</Muted>
            {data.state === 'current' && <Line left="On track for" right={money(data.forecast, 'SGD')} />}
          </>
        )}
      </Card>

      <Card>
        <Heading right={data.allocated > 0 ? <Text style={{ color: c.muted, fontSize: 12 }}>{money(data.allocated, 'SGD')} planned</Text> : undefined}>By category</Heading>
        <Muted>Tap a category to give it a budget.</Muted>
        {data.rows.map((r) => (
          <View key={r.id} style={{ marginBottom: 6 }}>
            <Line
              left={r.name}
              right={`${money(r.spent, 'SGD')}${r.budget ? ` of ${money(r.budget, 'SGD')}` : ''}`}
              rightColor={r.level?.level === 'over' ? c.bad : r.level?.level === 'warn' ? c.warn : undefined}
              onPress={() => edit({ kind: 'category', id: r.id, name: r.name, budget: r.budget })}
            />
            {r.budget && r.level ? <Bar fraction={r.level.pct / 100} color={levelFill(c, r.level.level)} /> : null}
          </View>
        ))}
      </Card>

      <Card>
        <Heading right={<Button small kind="plain" label="Add goal" onPress={() => edit({ kind: 'goal' })} />}>Goals</Heading>
        {data.goals.length === 0 && <Muted>Something to save towards, like a trip. You record what you put aside.</Muted>}
        <FormError message={remove.error} />
        {data.goals.map((g) => {
          const pct = Math.min(100, Math.round((g.saved_minor / g.target_minor) * 100));
          const sub =
            g.saved_minor >= g.target_minor
              ? 'Reached.'
              : g.pace && g.target_date
                ? `${pct}% · ${money(g.pace.monthly, 'SGD')} a month to reach it by ${byDate(g.target_date)}`
                : `${pct}% · ${money(g.target_minor - g.saved_minor, 'SGD')} to go`;
          return (
            <View key={g.id} style={{ marginBottom: 10 }}>
              <Line left={g.name} right={`${money(g.saved_minor, 'SGD')} of ${money(g.target_minor, 'SGD')}`} sub={sub} />
              <Bar fraction={pct / 100} color={c.p1} />
              <View style={[screenStyles.row2, { marginTop: 8 }]}>
                <Button small kind="plain" label="Put money in or take out" onPress={() => edit({ kind: 'save', id: g.id, name: g.name })} />
                <Button small kind="danger" label="Delete" busy={remove.busy} onPress={async () => (await confirmed(`Remove "${g.name}"?`)) && remove.submit(() => act('budgets', 'deleteGoal', { id: g.id }))} />
              </View>
            </View>
          );
        })}
      </Card>
    </>
  );
}

/** One amount: the month's budget, a category's, or money into or out of a goal. */
function AmountSheet({ editing, data, onClose }: { editing: Editing; data: BudgetsData; onClose(): void }) {
  const open = editing?.kind === 'overall' || editing?.kind === 'category' || editing?.kind === 'save';
  const start = editing?.kind === 'overall' ? amountText(data.overall) : editing?.kind === 'category' ? amountText(editing.budget) : '';
  return open ? <AmountForm key={JSON.stringify(editing)} editing={editing} start={start} onClose={onClose} /> : null;
}

function AmountForm({ editing, start, onClose }: { editing: NonNullable<Editing>; start: string; onClose(): void }) {
  const [amount, setAmount] = useState(start);
  const [way, setWay] = useState<'in' | 'out'>('in');
  const { busy, error, submit } = useSubmit();
  const title = editing.kind === 'overall' ? 'Monthly budget' : editing.kind === 'category' ? `Budget for ${editing.name}` : editing.kind === 'save' ? editing.name : '';
  const run = () =>
    editing.kind === 'overall'
      ? act('budgets', 'setOverall', { amount })
      : editing.kind === 'category'
        ? act('budgets', 'setCategory', { category_id: editing.id, amount })
        : act('budgets', 'saveToGoal', { id: editing.kind === 'save' ? editing.id : 0, amount, way });
  return (
    <Sheet visible title={title} onClose={onClose}>
      {editing.kind === 'save' && (
        <Choice
          options={[
            { value: 'in', label: 'Put in' },
            { value: 'out', label: 'Take out' },
          ]}
          value={way}
          onChange={setWay}
        />
      )}
      <Field label="Amount (SGD)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="500" autoFocus />
      {editing.kind !== 'save' && <Muted>Leave it empty for no budget.</Muted>}
      <FormError message={error} />
      <View style={{ marginTop: 12 }}>
        <Button
          label="Save"
          busy={busy}
          onPress={async () => {
            if (await submit(run)) onClose();
          }}
        />
      </View>
    </Sheet>
  );
}

function GoalSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [date, setDate] = useState('');
  const { busy, error, submit } = useSubmit();
  return (
    <Sheet visible={visible} title="New goal" onClose={onClose}>
      <Field label="Name" value={name} onChangeText={setName} placeholder="Japan trip" />
      <Field label="How much (SGD)" value={target} onChangeText={setTarget} keyboardType="decimal-pad" placeholder="2000" />
      <Field label="By when (optional)" value={date} onChangeText={setDate} placeholder="2027-06-30" />
      <FormError message={error} />
      <Button
        label="Add goal"
        busy={busy}
        onPress={async () => {
          if (await submit(() => act('budgets', 'addGoal', { name, target, date: date.trim() }))) {
            setName('');
            setTarget('');
            setDate('');
            onClose();
          }
        }}
      />
    </Sheet>
  );
}
