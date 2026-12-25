import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import type { OpenDebt } from '../../data/debts';
import { Amount } from '../currency/Amount';

/** What a card or loan takes this time: the statement, the least, or nothing the app knows of. */
export function DebtAmount({ debt, align }: { debt: OpenDebt; align?: 'left' }) {
  const { toPay, account, due, terms } = debt;
  if (toPay === null)
    return (
      <Text variant="caption" tone="muted">
        See your statement
      </Text>
    );
  const atLeast = account.type === 'credit_card' && !terms.paidInFull && toPay === due.least;
  return (
    <VStack align={align === 'left' ? 'flex-start' : 'flex-end'}>
      <Amount amount={toPay} currency={account.currency} align={align ?? 'right'} />
      {atLeast ? (
        <Text variant="caption" tone="muted">
          at least
        </Text>
      ) : null}
    </VStack>
  );
}
