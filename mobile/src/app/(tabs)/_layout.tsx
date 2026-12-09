import { router, Tabs } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { useTheme } from '@/theme';

/** The + between the four tabs: opens Add by hand over whatever tab you are on. */
function AddButton() {
  const c = useTheme();
  return (
    <View style={styles.slot}>
      <Pressable onPress={() => router.push('/add')} accessibilityRole="button" accessibilityLabel="Add by hand" style={[styles.add, { backgroundColor: c.p2 }]}>
        <Icon name="plus" size={26} color={c.onP2} />
      </Pressable>
    </View>
  );
}

// Four tabs, as on the web's phone layout, with the + in the middle; everything else sits under More.
export default function TabsLayout() {
  const c = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.p1Ink,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: { backgroundColor: c.card, borderTopColor: c.line },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ color }) => <Icon name="home" size={22} color={color} /> }} />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: ({ color }) => <Icon name="list" size={22} color={color} /> }} />
      <Tabs.Screen name="new" options={{ title: 'Add', tabBarButton: () => <AddButton /> }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar', tabBarIcon: ({ color }) => <Icon name="calendar" size={22} color={color} /> }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: ({ color }) => <Icon name="settings" size={22} color={color} /> }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  add: {
    width: 52,
    height: 52,
    borderRadius: 26,
    marginTop: -18,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
});
