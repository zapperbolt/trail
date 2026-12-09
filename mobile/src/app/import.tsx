import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { getImport, importAct, uploadStatement } from '@/api/client';
import type { ImportPreview, StatementRow } from '@/api/types';
import { Button, FormError, useSubmit } from '@/components/form';
import { Heading, Line, Muted } from '@/components/Screen';
import { Card } from '@/components/ui';
import { money } from '@/format';
import { useTheme } from '@/theme';

const LABEL = { debit: 'Spent', credit: 'Received', transfer: 'Own transfer' } as const;
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-SG', { timeZone: 'UTC', day: 'numeric', month: 'short' });

/**
 * Import a statement, as the website's Import page: pick the PDF, look over every entry Trail
 * read from it, and import the ticked ones. Ones already in Trail start unticked; ones imported
 * before can't be ticked at all.
 */
export default function Import() {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [done, setDone] = useState<number | null>(null);
  const send = useSubmit();
  const finish = useSubmit();

  const choose = () =>
    send.submit(async () => {
      const got = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
      if (got.canceled || !got.assets[0]) return;
      const a = got.assets[0];
      // In a browser the picker hands over the File itself; on a phone, a path to it.
      const file = Platform.OS === 'web' && a.file ? a.file : { uri: a.uri, name: a.name, type: a.mimeType ?? 'application/pdf' };
      const { id } = await uploadStatement(file, a.name);
      const { preview: p } = await getImport(id);
      setPreview(p);
      setPicked(Object.fromEntries(p.rows.map((r) => [r.i, r.status === 'new'])));
      setDone(null);
    });

  if (!preview) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        {done !== null && (
          <Card>
            <Heading>
              {done} {done === 1 ? 'entry' : 'entries'} imported.
            </Heading>
            <View style={{ height: 8 }} />
            <Button small kind="plain" label="Sort them" onPress={() => router.push('/review')} />
          </Card>
        )}
        <Card>
          <Muted>Upload a DBS or POSB monthly statement PDF. You review every entry first; ones already in Trail are skipped.</Muted>
          <View style={{ height: 12 }} />
          <Button label={send.busy ? 'Reading…' : 'Choose PDF'} busy={send.busy} onPress={choose} />
          <FormError message={send.error} />
          <Muted>The PDF is read and dropped at once. Only the entries are kept, for an hour, until you import them.</Muted>
        </Card>
      </ScrollView>
    );
  }

  const rows = preview.rows;
  const count = rows.filter((r) => picked[r.i]).length;
  const tally = { fresh: rows.filter((r) => r.status === 'new').length, matched: rows.filter((r) => r.status === 'matched').length, imported: rows.filter((r) => r.status === 'imported').length };
  const tick = (which: 'all' | 'new' | 'none') =>
    setPicked(Object.fromEntries(rows.map((r) => [r.i, r.status !== 'imported' && (which === 'all' || (which === 'new' && r.status === 'new'))])));

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Card>
        <Heading>What was found</Heading>
        {preview.accounts.map((a) => (
          <View key={a.number} style={{ marginBottom: 8 }}>
            <Line left="Account" right={a.name} />
            <Line left="Entries" right={String(a.rows)} />
            <Line left="Money out" right={money(a.out, 'SGD')} />
            <Line left="Money in" right={money(a.in, 'SGD')} />
            <Muted>{a.checked ? "Adds up to the statement's own totals." : "Does not add up to the statement's totals. Some entries may be missing."}</Muted>
          </View>
        ))}
        {preview.warnings.map((w) => (
          <Muted key={w}>{w}</Muted>
        ))}
        <Muted>
          {tally.fresh} new · {tally.matched} already in Trail from a bank alert or by hand{tally.imported ? ` · ${tally.imported} imported from a statement before` : ''}
        </Muted>
        <View style={{ height: 12 }} />
        <Button
          label={finish.busy ? 'Importing…' : `Import ${count} ${count === 1 ? 'entry' : 'entries'}`}
          disabled={count === 0}
          busy={finish.busy}
          onPress={async () => {
            let added = 0;
            const ok = await finish.submit(async () => {
              added = (await importAct('confirm', { id: preview.id, row: rows.filter((r) => picked[r.i]).map((r) => r.i) })).done ?? 0;
            });
            if (ok) {
              setPreview(null);
              setDone(added);
            }
          }}
        />
        <View style={{ height: 8 }} />
        <Button
          label="Cancel"
          kind="plain"
          onPress={async () => {
            await finish.submit(() => importAct('cancel', { id: preview.id }));
            setPreview(null);
          }}
        />
        <FormError message={finish.error} />
        <Muted>Card entries use the day you paid. Times are set to midday.</Muted>
      </Card>

      <Card>
        <View style={styles.tickRow}>
          <Muted>
            {count} of {rows.length} ticked
          </Muted>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Button small kind="plain" label="All" onPress={() => tick('all')} />
            <Button small kind="plain" label="New only" onPress={() => tick('new')} />
            <Button small kind="plain" label="None" onPress={() => tick('none')} />
          </View>
        </View>
        {rows.map((r) => (
          <Entry key={r.i} r={r} on={!!picked[r.i]} onToggle={() => setPicked((p) => ({ ...p, [r.i]: !p[r.i] }))} />
        ))}
      </Card>
    </ScrollView>
  );
}

function Entry({ r, on, onToggle }: { r: StatementRow; on: boolean; onToggle(): void }) {
  const c = useTheme();
  const locked = r.status === 'imported';
  return (
    <Pressable
      onPress={locked ? undefined : onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled: locked }}
      style={[styles.entry, { borderTopColor: c.line, opacity: locked ? 0.5 : 1 }]}>
      <View style={[styles.box, { borderColor: on ? c.p1 : c.faint, backgroundColor: on ? c.p1 : 'transparent' }]}>{on && <Text style={{ color: c.onP1, fontSize: 12, fontWeight: '800' }}>✓</Text>}</View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.ink, fontSize: 14 }} numberOfLines={1}>
          {r.counterparty ?? r.type}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12 }}>
          {day(r.date)} · {LABEL[r.direction]}
          {r.status === 'matched' ? ' · already in Trail' : r.status === 'imported' ? ' · imported before' : ''}
        </Text>
      </View>
      <Text style={{ color: r.flow === 'in' ? c.p1Ink : c.ink, fontSize: 14, fontVariant: ['tabular-nums'] }}>
        {r.flow === 'in' ? '+' : '−'}
        {money(r.amount_minor, 'SGD', false)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 32, maxWidth: 560, width: '100%', alignSelf: 'center' },
  tickRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
