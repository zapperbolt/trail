import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';

import { act, getScreen, SITE } from '@/api/client';
import type { Category, SettingsData } from '@/api/types';
import { useAuth } from '@/auth';
import { Button, Choice, Field, FormError, Sheet, Toggle, confirmed, useSubmit } from '@/components/form';
import { Heading, Line, Muted, Screen, WebOnly } from '@/components/Screen';
import { Card } from '@/components/ui';
import { shareExport } from '@/export';
import { addPasskeyHere, canUsePasskeys, cancelled } from '@/passkeys';
import { sgtShortDay } from '@/format';
import { usePrefs } from '@/prefs';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

type CategoryType = 'spend' | 'earned' | 'other' | 'offset' | 'both';
const TYPES: { value: CategoryType; label: string }[] = [
  { value: 'spend', label: 'Spending' },
  { value: 'earned', label: 'Income' },
  { value: 'other', label: 'Other money in' },
  { value: 'offset', label: 'Pays back spending' },
  { value: 'both', label: 'Both' },
];
const typeOf = (c: Category): CategoryType => (c.kind === 'income' ? (c.money_in ?? 'earned') : c.kind);
const RULE_ACTION = { category: 'Set category', ignore: 'Exclude from totals', mark_transfer: 'Own transfer' } as const;
const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_THEME = { p1: '#3f4a5a', p2: '#3b5bff' };

/** Runs a step that the server does a little at a time (deleting), until it says it is done. */
async function untilWiped(step: () => Promise<{ wiped?: boolean }>): Promise<void> {
  for (let i = 0; i < 60; i++) if ((await step()).wiped) return;
  throw new Error('Still deleting. Press the button again to continue.');
}

export default function Settings() {
  const load = useLoad('settings', () => getScreen('settings'));
  return <Screen {...load}>{(data) => <Body data={data} />}</Screen>;
}

function Body({ data }: { data: SettingsData }) {
  const c = useTheme();
  const [copied, setCopied] = useState(false);
  const [category, setCategory] = useState<Category | 'new' | null>(null);
  const prefs = useSubmit();

  return (
    <>
      <MyEmail data={data} />

      <Card>
        <Heading>Bank emails</Heading>
        <Muted>In Gmail, forward your bank&apos;s alerts to this private address. Keep it to yourself.</Muted>
        <Muted>
          Missing small payments? Banks only email above a set amount. In your bank&apos;s app, set the alert amount to the lowest it allows (S$0.01) for cards, PayNow and transfers, and ATM
          withdrawals.
        </Muted>
        {data.inbox && (
          <Pressable
            onPress={async () => {
              await Clipboard.setStringAsync(data.inbox!);
              setCopied(true);
            }}
            accessibilityRole="button"
            accessibilityHint="Copies the address"
            style={{ backgroundColor: c.well, borderRadius: 12, padding: 12, marginTop: 8 }}>
            <Text style={{ color: c.ink, fontFamily: 'monospace', fontSize: 14 }}>{data.inbox}</Text>
            <Text style={{ color: c.muted, fontSize: 12, marginTop: 4 }}>{copied ? 'Copied.' : 'Tap to copy.'}</Text>
          </Pressable>
        )}
        {data.verification && (
          <View style={{ backgroundColor: c.tint2, borderRadius: 12, padding: 12, marginTop: 8 }}>
            <Text style={{ color: c.ink, fontWeight: '600' }}>Gmail confirmation received</Text>
            {data.verification.link ? (
              <>
                <View style={{ height: 8 }} />
                <Button small label="Confirm in Gmail" onPress={() => Linking.openURL(data.verification!.link!)} />
                <Muted>Opens Google&apos;s confirmation page; tap Confirm there.</Muted>
              </>
            ) : (
              <Muted>{data.verification.subject}</Muted>
            )}
          </View>
        )}
        <Line left="Emails received" right={String(data.emailCount)} sub={data.lastEmailAt ? `Last on ${sgtShortDay(data.lastEmailAt)}` : 'None yet'} />
        <Line left="Banks Trail reads" sub={[...data.builtinBanks.map((b) => b.name), ...data.banks.map((b) => `${b.name} (${b.domain})`)].join(', ')} />
      </Card>

      <Card>
        <Heading>Appearance</Heading>
        <Choice
          label="Light or dark"
          options={[
            { value: 'system', label: 'Like the device' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          value={data.mode}
          onChange={(mode) => prefs.submit(() => act('settings', 'setMode', { mode }))}
        />
        <Toggle label="Hide amounts" sub="For looking at Trail in public. Figures show as dots here and on the website." value={data.hideAmounts} onChange={() => prefs.submit(() => act('settings', 'toggleHide'))} />
        <Toggle
          label="Emails to you"
          sub={`A summary every Monday, and a nudge at 80% and 100% of your budget.${
            data.digest && data.digestStatus
              ? data.digestStatus.ok
                ? ` Last sent ${sgtShortDay(data.digestStatus.at)}.`
                : ` Could not send on ${sgtShortDay(data.digestStatus.at)}: your address must be verified under Email Routing in Cloudflare.`
              : ''
          }`}
          value={data.digest}
          onChange={() => prefs.submit(() => act('settings', 'toggleDigest'))}
        />
        <FormError message={prefs.error} />
      </Card>

      <PayDay data={data} />
      <Colours data={data} />
      {data.people && <People people={data.people} />}

      <Card>
        <Heading>Unlock</Heading>
        <Muted>Face ID, a fingerprint or a device PIN instead of an emailed code. A passkey added on one device works on your others on the same iCloud or Google account.</Muted>
        <Passkeys data={data} />
        <AddPasskey />
      </Card>

      <Rules data={data} />

      <Card>
        <Heading right={<Button small kind="plain" label="Add" onPress={() => setCategory('new')} />}>Categories</Heading>
        {data.categories.map((x) => (
          <Line key={x.id} left={x.name} right={TYPES.find((t) => t.value === typeOf(x))?.label} rightColor={c.muted} onPress={() => setCategory(x)} />
        ))}
        <FillOlder />
      </Card>

      <YourData data={data} />
      <WebOnly what="Adding the banks Trail accepts emails from is" />
      <SignOut />
      {category && <CategorySheet key={category === 'new' ? 'new' : category.id} category={category} onClose={() => setCategory(null)} />}
    </>
  );
}

/** Common Singapore shops are filed as they arrive; this fills older ones that have no category. */
function FillOlder() {
  const [said, setSaid] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  return (
    <View style={{ marginTop: 12 }}>
      <Muted>Common Singapore shops are filed for you. Your rules win. This fills older ones with no category.</Muted>
      <View style={{ height: 8 }} />
      <Button
        small
        kind="plain"
        label="Fill older"
        busy={busy}
        onPress={() =>
          submit(async () => {
            const r = await act<{ filled: number; more: boolean }>('settings', 'fillCategories');
            setSaid(`${r.filled === 0 ? 'Nothing to fill in.' : `${r.filled} filled in.`}${r.more ? ' Press again to continue.' : ''}`);
          })
        }
      />
      {said && <Muted>{said}</Muted>}
      <FormError message={error} />
    </View>
  );
}

/** "Signed in as", and changing the address with a code sent to the new one. */
function MyEmail({ data }: { data: SettingsData }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { busy, error, submit } = useSubmit();
  return (
    <Card>
      <Heading right={<Button small kind="plain" label="Change" onPress={() => setOpen(true)} />}>Signed in as</Heading>
      <Line left={data.me.email} right={data.me.admin ? 'Host' : undefined} />
      {done && <Muted>Email changed.</Muted>}
      <Sheet visible={open} title="Change email" onClose={() => setOpen(false)}>
        {sentTo ? (
          <Field label={`Code sent to ${sentTo}`} value={code} onChangeText={setCode} keyboardType="number-pad" placeholder="123456" autoFocus />
        ) : (
          <Field label="New email" value={email} onChangeText={setEmail} keyboardType="email-address" placeholder="you@example.com" autoFocus />
        )}
        <FormError message={error} />
        <Button
          label={sentTo ? 'Confirm' : 'Send code'}
          busy={busy}
          onPress={async () => {
            if (!sentTo) {
              let to = '';
              if (await submit(async () => (to = (await act<{ emailSentTo: string }>('settings', 'changeEmail', { email })).emailSentTo))) setSentTo(to);
              return;
            }
            if (await submit(() => act('settings', 'changeEmail', { email: sentTo, code }))) {
              setDone(true);
              setOpen(false);
              setSentTo(null);
              setCode('');
              setEmail('');
            }
          }}
        />
      </Sheet>
    </Card>
  );
}

function PayDay({ data }: { data: SettingsData }) {
  const [kind, setKind] = useState(data.payRule.kind);
  const [day, setDay] = useState(String(data.payRule.day));
  const [shift, setShift] = useState(data.payRule.shift);
  const { busy, error, submit } = useSubmit();
  return (
    <Card>
      <Heading>Pay day</Heading>
      <Muted>Your month runs from one pay day to the next. A day off is a weekend or Singapore public holiday.</Muted>
      <View style={{ height: 8 }} />
      <Choice
        options={[
          { value: 'first', label: 'First working day' },
          { value: 'last', label: 'Last working day' },
          { value: 'day', label: 'A date' },
        ]}
        value={kind}
        onChange={setKind}
      />
      {kind === 'day' && (
        <>
          <Field label="Date" value={day} onChangeText={setDay} keyboardType="number-pad" placeholder="25" />
          <Choice
            label="If a day off"
            options={[
              { value: 'none', label: 'Same day' },
              { value: 'before', label: 'Before' },
              { value: 'after', label: 'After' },
            ]}
            value={shift}
            onChange={setShift}
          />
        </>
      )}
      <FormError message={error} />
      <Button label="Save pay day" kind="plain" busy={busy} onPress={() => submit(() => act('settings', 'payDay', { kind, day, shift }))} />
    </Card>
  );
}

function Swatch({ p1, p2, on, onPress, label }: { p1: string; p2: string; on: boolean; onPress(): void; label: string }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      style={{ flexDirection: 'row', borderRadius: 12, overflow: 'hidden', borderWidth: 2, borderColor: on ? c.ink : c.line }}>
      <View style={{ width: 24, height: 36, backgroundColor: p1 }} />
      <View style={{ width: 24, height: 36, backgroundColor: p2 }} />
    </Pressable>
  );
}

/** The two colours: one of five presets, or a mix of your own that takes a preset's place. */
function Colours({ data }: { data: SettingsData }) {
  const c = useTheme();
  const { theme } = usePrefs();
  const [p1, setP1] = useState(theme.p1);
  const [p2, setP2] = useState(theme.p2);
  const [replacing, setReplacing] = useState(false);
  const { busy, error, submit } = useSubmit();
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const mix = { p1: p1.trim(), p2: p2.trim() };
  const valid = HEX.test(mix.p1) && HEX.test(mix.p2);
  const isPreset = data.presets.some((x) => same(x.p1, mix.p1) && same(x.p2, mix.p2));
  const saved = same(mix.p1, theme.p1) && same(mix.p2, theme.p2);
  const pick = (x: { p1: string; p2: string }) => {
    setP1(x.p1);
    setP2(x.p2);
  };
  return (
    <Card>
      <Heading>Colours</Heading>
      <Muted>The first colour is for money in, links and buttons; the second for the + button, bars and badges.</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 }}>
        {data.presets.map((x, i) => (
          <Swatch key={i} p1={x.p1} p2={x.p2} on={same(x.p1, mix.p1) && same(x.p2, mix.p2)} onPress={() => pick(x)} label={`Preset ${i + 1}`} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Field label="First colour" value={p1} onChangeText={setP1} placeholder="#3f4a5a" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Second colour" value={p2} onChangeText={setP2} placeholder="#3b5bff" />
        </View>
      </View>
      {replacing && valid && !isPreset ? (
        <>
          <Text style={{ color: c.ink, fontWeight: '600' }}>Replace which preset?</Text>
          <Muted>Your mix takes its place. There are always five.</Muted>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 }}>
            {data.presets.map((x, i) => (
              <Swatch
                key={i}
                p1={x.p1}
                p2={x.p2}
                on={false}
                label={`Replace preset ${i + 1}`}
                onPress={async () => {
                  if (await submit(() => act('settings', 'setTheme', { ...mix, replace: i }))) setReplacing(false);
                }}
              />
            ))}
          </View>
          <Button small kind="plain" label="Cancel" onPress={() => setReplacing(false)} />
        </>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {isPreset || !valid ? (
            <Button small label={saved ? 'Saved' : 'Save'} disabled={!valid || saved} busy={busy} onPress={() => submit(() => act('settings', 'setTheme', mix))} />
          ) : (
            <Button small label="Save as preset" onPress={() => setReplacing(true)} />
          )}
          <Button small kind="plain" label="Reset" onPress={() => pick(DEFAULT_THEME)} />
        </View>
      )}
      <FormError message={error ?? (!valid ? 'Colours look like #3b5bff.' : null)} />
    </Card>
  );
}

function People({ people }: { people: NonNullable<SettingsData['people']> }) {
  const [email, setEmail] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  return (
    <Card>
      <Heading>
        People · {people.users.length + people.invites.length} of {people.places}
      </Heading>
      <Muted>Everyone&apos;s data is in one database, which keeps each person&apos;s rows apart. Nobody sees anyone else&apos;s money, you included.</Muted>
      {people.users.map((u) => (
        <View key={u.email} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Line left={u.email} />
          </View>
          {u.admin ? (
            <Muted>Host</Muted>
          ) : (
            <Button
              small
              kind="danger"
              label={removing === u.email ? 'Removing…' : 'Remove'}
              busy={removing === u.email}
              disabled={!!removing}
              onPress={async () => {
                if (!(await confirmed(`Remove ${u.email} and everything of theirs? This cannot be undone.`, 'Remove'))) return;
                setRemoving(u.email);
                await submit(async () => {
                  for (let i = 0; i < 60; i++) if ((await act<{ removed: boolean }>('settings', 'removePerson', { email: u.email })).removed) return;
                  throw new Error('Still removing. Press Remove again to continue.');
                });
                setRemoving(null);
              }}
            />
          )}
        </View>
      ))}
      {people.invites.map((i) => (
        <View key={i.email} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Line left={i.email} sub="Invited, not signed in yet" />
          </View>
          <Button small kind="danger" label="Remove" busy={busy} onPress={() => submit(() => act('settings', 'uninvite', { email: i.email }))} />
        </View>
      ))}
      <View style={{ height: 8 }} />
      <Field label="Invite by email" value={email} onChangeText={setEmail} keyboardType="email-address" placeholder="friend@example.com" />
      <FormError message={error} />
      <Button
        label="Invite"
        kind="plain"
        busy={busy}
        onPress={async () => {
          if (await submit(() => act('settings', 'invite', { email }))) setEmail('');
        }}
      />
      <Muted>They sign in with that email and a code sent to it. On Cloudflare&apos;s free plan, codes only reach addresses you have verified under Email Routing, so add theirs there too.</Muted>
    </Card>
  );
}

function Passkeys({ data }: { data: SettingsData }) {
  const { busy, error, submit } = useSubmit();
  return (
    <>
      {data.passkeys.map((k) => (
        <View key={k.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Line left={`Passkey from your ${k.name}`} sub={`Added ${sgtShortDay(k.created_at)}`} />
          </View>
          <Button
            small
            kind="danger"
            label="Remove"
            busy={busy}
            onPress={async () => (await confirmed(`Remove the passkey from your ${k.name}?`, 'Remove')) && submit(() => act('settings', 'removePasskey', { id: k.id }))}
          />
        </View>
      ))}
      <FormError message={error} />
    </>
  );
}

function AddPasskey() {
  const [note, setNote] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  if (!canUsePasskeys()) return <Muted>Add a passkey from the Trail app on your phone, or on the website.</Muted>;
  return (
    <View style={{ marginTop: 8 }}>
      <Button
        small
        label="Add this phone"
        busy={busy}
        onPress={() =>
          submit(async () => {
            setNote(null);
            try {
              await addPasskeyHere();
            } catch (e) {
              if (cancelled(e)) return;
              // The phone already has one for Trail, shared through iCloud or Google.
              if (e instanceof Error && /exclude|already|InvalidState/i.test(`${e.name} ${e.message}`)) {
                setNote('This phone can already unlock Trail. A passkey added on another device is shared with it through your iCloud or Google account.');
                return;
              }
              throw e;
            }
          })
        }
      />
      {note && <Muted>{note}</Muted>}
      <FormError message={error} />
    </View>
  );
}

function Rules({ data }: { data: SettingsData }) {
  const [pattern, setPattern] = useState('');
  const [action, setAction] = useState<keyof typeof RULE_ACTION>('category');
  const [category, setCategory] = useState<number | null>(data.categories[0]?.id ?? null);
  const add = useSubmit();
  const remove = useSubmit();
  return (
    <Card>
      <Heading>Rules</Heading>
      <Muted>Applies when a name contains the text. Confirmed rows are never changed.</Muted>
      <View style={{ height: 8 }} />
      <Field label="Name contains" value={pattern} onChangeText={setPattern} placeholder="GRAB" />
      <Choice options={(Object.keys(RULE_ACTION) as (keyof typeof RULE_ACTION)[]).map((k) => ({ value: k, label: RULE_ACTION[k] }))} value={action} onChange={setAction} />
      {action === 'category' && <Choice label="Category" options={data.categories.map((x) => ({ value: x.id as number | null, label: x.name }))} value={category} onChange={setCategory} />}
      <FormError message={add.error} />
      <Button
        label="Add rule"
        kind="plain"
        busy={add.busy}
        onPress={async () => {
          if (await add.submit(() => act('settings', 'addRule', { pattern, action, category_id: category ?? '' }))) setPattern('');
        }}
      />
      <FormError message={remove.error} />
      {data.rules.map((r) => (
        <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Line left={`“${r.pattern}” → ${RULE_ACTION[r.action] ?? r.action}${r.category ? `: ${r.category}` : ''}`} />
          </View>
          <Button small kind="danger" label="Remove" busy={remove.busy} onPress={() => remove.submit(() => act('settings', 'deleteRule', { id: r.id }))} />
        </View>
      ))}
    </Card>
  );
}

function YourData({ data }: { data: SettingsData }) {
  const { signOut } = useAuth();
  const [confirmText, setConfirmText] = useState('');
  const [wiped, setWiped] = useState(false);
  const files = useSubmit();
  const wipe = useSubmit();
  const ready = confirmText.trim() === 'DELETE';
  return (
    <Card>
      <Heading>Your data</Heading>
      <Muted>Trail only sees emails you forward to its address. It never signs in to your bank or to Gmail, and it cannot move money.</Muted>
      <Muted>
        {data.me.admin
          ? 'Everything is stored in your own Neon database and your own Cloudflare account. Nothing is shared with anyone else, and there are no trackers.'
          : "Your data is in a database shared by everyone here, on the Neon and Cloudflare accounts of whoever invited you. The database keeps each person's rows apart, so other people here cannot see yours. The host runs the accounts, so trust them as you would anyone holding your data."}
      </Muted>
      <Line left="Transactions" right={String(data.stored.transactions)} />
      <Line left="Original emails kept" right={String(data.stored.emails_kept)} />
      <Line left="Original emails deleted" right={String(data.stored.emails_deleted)} />
      <Muted>CSV opens in a spreadsheet. Backup holds everything, rules and budgets included.</Muted>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
        <Button small kind="plain" label="CSV" busy={files.busy} onPress={() => files.submit(() => shareExport('/export', { from: '2000-01-01' }))} />
        <Button small kind="plain" label="Backup" busy={files.busy} onPress={() => files.submit(() => shareExport('/export/backup'))} />
        <Button small kind="plain" label="Import statement" onPress={() => router.push('/import')} />
      </View>
      <FormError message={files.error} />
      <Muted>
        {data.lastBackup ? `Last automatic backup ${sgtShortDay(data.lastBackup.at)}, kept in ${data.lastBackup.where}.` : 'An automatic backup runs every Sunday. None has run yet.'} Original bank
        emails are deleted 90 days after you confirm a transaction.
      </Muted>

      <View style={{ height: 20 }} />
      <Heading>{data.me.admin ? 'Delete all data' : 'Delete my account'}</Heading>
      <Muted>
        {data.me.admin
          ? 'Removes every transaction, stored email, account, rule, budget and backup. This cannot be undone. Colours and appearance are kept.'
          : 'Deletes everything of yours and the account itself. This cannot be undone.'}
      </Muted>
      {wiped ? (
        <Muted>Everything has been deleted.</Muted>
      ) : (
        <>
          <Field label="Type DELETE to confirm" value={confirmText} onChangeText={setConfirmText} placeholder="DELETE" />
          <FormError message={wipe.error} />
          <Button
            kind="danger"
            label={wipe.busy ? 'Deleting…' : data.me.admin ? 'Delete everything' : 'Delete account'}
            disabled={!ready}
            busy={wipe.busy}
            onPress={async () => {
              const action = data.me.admin ? 'wipe' : 'deleteAccount';
              if (!(await wipe.submit(() => untilWiped(() => act<{ wiped?: boolean }>('settings', action, { confirm: confirmText }))))) return;
              setConfirmText('');
              if (data.me.admin) setWiped(true);
              else await signOut();
            }}
          />
        </>
      )}
    </Card>
  );
}

function SignOut() {
  const { signOut } = useAuth();
  const all = useSubmit();
  return (
    <View style={{ gap: 8 }}>
      <Button label="Sign out" kind="plain" onPress={signOut} />
      <Button
        label="Sign out on every device"
        kind="danger"
        busy={all.busy}
        onPress={async () => {
          if (!(await confirmed('Sign out on every device, this one included?', 'Sign out'))) return;
          if (await all.submit(() => act('settings', 'signOutEverywhere'))) await signOut();
        }}
      />
      <FormError message={all.error} />
      {SITE ? <Button label="Privacy" kind="plain" small onPress={() => Linking.openURL(`${SITE}/privacy`)} /> : null}
    </View>
  );
}

function CategorySheet({ category, onClose }: { category: Category | 'new'; onClose(): void }) {
  const isNew = category === 'new';
  const [name, setName] = useState(isNew ? '' : category.name);
  const [type, setType] = useState<CategoryType>(isNew ? 'spend' : typeOf(category));
  const { busy, error, submit } = useSubmit();
  const save = async () => {
    const ok = isNew
      ? await submit(() => act('settings', 'addCategory', { name, type }))
      : await submit(async () => {
          if (name.trim() !== category.name) await act('settings', 'renameCategory', { id: category.id, name });
          if (type !== typeOf(category)) await act('settings', 'categoryType', { id: category.id, type });
        });
    if (ok) onClose();
  };
  return (
    <Sheet visible title={isNew ? 'New category' : category.name} onClose={onClose}>
      <Field label="Name" value={name} onChangeText={setName} placeholder="Pets" />
      <Choice label="Type" options={TYPES} value={type} onChange={setType} />
      <FormError message={error} />
      <Button label={isNew ? 'Add' : 'Save'} busy={busy} onPress={save} />
      {/* Other is where everything without a category goes, so it stays. */}
      {!isNew && category.name !== 'Other' && (
        <View style={{ marginTop: 24 }}>
          <Muted>Deleting it leaves its transactions with no category.</Muted>
          <View style={{ height: 8 }} />
          <Button
            label="Delete category"
            kind="danger"
            busy={busy}
            onPress={async () => {
              if ((await confirmed(`Delete "${category.name}"?`)) && (await submit(() => act('settings', 'deleteCategory', { id: category.id })))) onClose();
            }}
          />
        </View>
      )}
    </Sheet>
  );
}
