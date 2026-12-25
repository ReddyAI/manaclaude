import { memo } from 'react';
import { MoneyText } from '../../design/components/MoneyText';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { goTo } from '../../navigation/navigate';
import { PersonRow } from './PersonRow';
import { useSharedOverview } from './useSharedOverview';

const SHOWN = 3;

/** Who owes what, on Home. Nothing while everyone is even. */
export const SharedCard = memo(function SharedCard() {
  const { open, owed, owe, currency } = useSharedOverview();
  if (open.length === 0) return null;
  const net = owed - owe;
  return (
    <Section
      title="Shared costs"
      trailing={
        open.length > 1 ? (
          <Text variant="label" tone="muted" numeric>
            <MoneyText
              amount={Math.abs(net)}
              currency={currency}
              size="small"
              tone="muted"
              format={{ cents: 'never' }}
            />
            {net >= 0 ? ' owed to you' : ' you owe'}
          </Text>
        ) : undefined
      }
      onPressTitle={() => goTo('/shared')}
      testID="home-shared"
    >
      {open.slice(0, SHOWN).map((line) => (
        <PersonRow key={line.person.id} line={line} />
      ))}
    </Section>
  );
});
