import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from 'react-native';

import { ApiError } from '@/api/client';
import { changed } from '@/changes';
import { useTheme } from '@/theme';

/** A labelled text box. */
export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  multiline,
  autoFocus,
}: {
  label: string;
  value: string;
  onChangeText(v: string): void;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  multiline?: boolean;
  autoFocus?: boolean;
}) {
  const c = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.faint}
        keyboardType={keyboardType}
        multiline={multiline}
        autoFocus={autoFocus}
        accessibilityLabel={label}
        style={[styles.input, multiline && styles.multiline, { color: c.ink, backgroundColor: c.well, borderColor: c.line }]}
      />
    </View>
  );
}

/** Pick one of a few: wraps onto more lines when there are many. */
export function Choice<V extends string | number | null>({
  label,
  options,
  value,
  onChange,
}: {
  label?: string;
  options: { value: V; label: string }[];
  // The options alone say what V is.
  value: NoInfer<V>;
  onChange(v: NoInfer<V>): void;
}) {
  const c = useTheme();
  return (
    <View style={styles.field}>
      {label ? <Text style={[styles.label, { color: c.muted }]}>{label}</Text> : null}
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={String(o.value)}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              style={[styles.chip, { backgroundColor: on ? c.p2 : c.well, borderColor: on ? c.p2 : c.line }]}>
              <Text style={{ color: on ? c.onP2 : c.ink, fontSize: 14, fontWeight: on ? '600' : '400' }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** An on/off line. */
export function Toggle({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange(v: boolean): void }) {
  const c = useTheme();
  return (
    <View style={styles.toggle}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.ink, fontSize: 15 }}>{label}</Text>
        {sub ? <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>{sub}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} trackColor={{ true: c.p2 }} />
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  busy = false,
  disabled = false,
  small = false,
}: {
  label: string;
  onPress(): void;
  kind?: 'primary' | 'plain' | 'danger';
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
}) {
  const c = useTheme();
  const bg = kind === 'primary' ? c.p2 : 'transparent';
  const fg = kind === 'primary' ? c.onP2 : kind === 'danger' ? c.bad : c.p2Ink;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: busy || disabled, busy }}
      style={({ pressed }) => [
        small ? styles.buttonSmall : styles.button,
        { backgroundColor: bg, borderColor: kind === 'primary' ? c.p2 : c.line, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 },
      ]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: small ? 13 : 15, fontWeight: '600' }}>{label}</Text>}
    </Pressable>
  );
}

export function FormError({ message }: { message: string | null }) {
  const c = useTheme();
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" style={{ color: c.bad, fontSize: 13, marginTop: 4 }}>
      {message}
    </Text>
  );
}

/** A panel that slides up over the screen, for one form. */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose(): void; children: ReactNode }) {
  const c = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} transparent={Platform.OS === 'web'}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.sheet, { backgroundColor: c.page }]}>
        <View style={[styles.sheetHead, { borderBottomColor: c.line }]}>
          <Text style={[styles.sheetTitle, { color: c.ink }]}>{title}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" hitSlop={10}>
            <Text style={{ color: c.p2Ink, fontSize: 16 }}>Cancel</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Runs one change and says how it went. On success every screen loads again; on failure the
 * server's own words are kept to show beside the form.
 */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    clear: () => setError(null),
    /** True when it worked. */
    async submit(change: () => Promise<unknown>): Promise<boolean> {
      setBusy(true);
      setError(null);
      try {
        await change();
        changed();
        return true;
      } catch (e) {
        setError(e instanceof ApiError || e instanceof Error ? e.message : 'That did not work. Try again.');
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}

/** Asks before something is deleted, as the web does; resolves true on yes. */
export function confirmed(question: string, yes = 'Delete'): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(question) ?? false);
  return new Promise((done) =>
    Alert.alert(question, undefined, [
      { text: 'Cancel', style: 'cancel', onPress: () => done(false) },
      { text: yes, style: 'destructive', onPress: () => done(true) },
    ], { cancelable: true, onDismiss: () => done(false) }),
  );
}

/** "12.50" for 1250 minor units, as a form shows an amount to edit. */
export function amountText(minor: number | null, currency: string | null = 'SGD'): string {
  if (minor === null) return '';
  const exp = currency && ['JPY', 'KRW', 'VND', 'IDR', 'TWD'].includes(currency) ? 0 : 2;
  return (minor / 10 ** exp).toFixed(exp);
}

/** The Singapore date and time a form edits, "YYYY-MM-DD HH:mm", from a stored time. */
export function sgtInput(iso: string | Date = new Date()): string {
  const d = new Date(new Date(iso).getTime() + 8 * 3_600_000);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

/** What the server reads: "YYYY-MM-DDTHH:mm". A space, as typed, is fine too. */
export const sgtField = (typed: string) => typed.trim().replace(' ', 'T');

const styles = StyleSheet.create({
  field: { marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '600', marginBottom: 6 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  button: { borderWidth: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', minHeight: 46 },
  buttonSmall: { borderWidth: 1, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  sheet: { flex: 1, ...(Platform.OS === 'web' ? { marginTop: 40, borderTopLeftRadius: 16, borderTopRightRadius: 16 } : {}) },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1 },
  sheetTitle: { fontSize: 17, fontWeight: '700' },
  sheetBody: { padding: 16, paddingBottom: 48, maxWidth: 560, width: '100%', alignSelf: 'center' },
});
