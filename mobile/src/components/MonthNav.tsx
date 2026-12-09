import { Pressable, StyleSheet, Text, View } from 'react-native';

import { shiftMonth } from '@/format';
import { useMonth } from '@/month';
import { useTheme } from '@/theme';

import { Icon } from './Icon';

/** The month with an arrow either side. `month` and `label` come from the server's answer. */
export function MonthNav({ month, label }: { month: string; label: string }) {
  const c = useTheme();
  const { setMonth } = useMonth();
  return (
    <View style={styles.row}>
      <Pressable onPress={() => setMonth(shiftMonth(month, -1))} hitSlop={12} accessibilityRole="button" accessibilityLabel="Previous month">
        <Icon name="left" color={c.muted} />
      </Pressable>
      <Text style={[styles.label, { color: c.ink }]}>{label}</Text>
      <Pressable onPress={() => setMonth(shiftMonth(month, 1))} hitSlop={12} accessibilityRole="button" accessibilityLabel="Next month">
        <Icon name="right" color={c.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  label: { fontSize: 16, fontWeight: '600' },
});
