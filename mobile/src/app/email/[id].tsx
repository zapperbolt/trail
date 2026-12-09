import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';

import { getEmail } from '@/api/client';
import { Line, Muted, Screen } from '@/components/Screen';
import { Card } from '@/components/ui';
import { sgtShortDay } from '@/format';
import { useTheme } from '@/theme';
import { useLoad } from '@/use-load';

/** The bank's email behind a transaction, in words: the app never draws a bank's own HTML. */
export default function Email() {
  const c = useTheme();
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const load = useLoad(`email:${id}`, () => getEmail(id));
  return (
    <Screen {...load}>
      {(email) => (
        <>
          <Card>
            <Line left="Subject" sub={email.subject ?? '(none)'} />
            <Line left="From" sub={email.from ?? 'Unknown'} />
            <Line left="Date" right={sgtShortDay(email.date)} />
            {email.purgeAfter && <Muted>Kept until {sgtShortDay(email.purgeAfter)}, then deleted.</Muted>}
          </Card>
          <Card>
            {email.text ? (
              <Text selectable style={{ color: c.ink, fontFamily: 'monospace', fontSize: 12, lineHeight: 18 }}>
                {email.text}
              </Text>
            ) : (
              <Muted>This email has no text to show.</Muted>
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}
