import { useMemo, useState } from 'react';
import { formatMoney, formatShortDate, gatheredCashBack, type Account } from '@manaclaude/shared';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { useOpened } from '../../design/useOpened';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { DetailRow } from '../transactions/DetailRow';
import { CashBackSheet } from './CashBackSheet';

/** On the page of a credit card: what it pays back, and what has come together so far. */
export function CashBackSection({ account }: { account: Account }) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const card = useSettings().cardRewards?.[account.id];
  const [editing, setEditing] = useState(false);
  const opened = useOpened(editing);
  const { cashBack } = lookups.moneyBack;
  const gathered = useMemo(
    () =>
      card
        ? gatheredCashBack(account.id, card, cashBack, data.transactions, data.moneyBack ?? [])
        : null,
    [card, account.id, cashBack, data.transactions, data.moneyBack],
  );
  const say = (amount: number) => formatMoney(amount, account.currency);
  const rates = card
    ? [
        ...card.rates.map(
          (r) => `${r.percent}% ${lookups.categoriesById.get(r.categoryId)?.name ?? 'a category'}`,
        ),
        ...(card.rest
          ? [`${card.rest}% ${card.rates.length > 0 ? 'the rest' : 'everything'}`]
          : []),
      ].join(', ')
    : null;
  return (
    <>
      <Section title="Cash back" testID="cash-back-section">
        <DetailRow
          label="What it pays"
          value={rates}
          empty="Add the rates"
          onPress={() => setEditing(true)}
          testID="cash-back-rates"
        />
        {gathered ? (
          <>
            <DetailRow
              label="Gathered"
              value={`About ${say(Math.max(0, gathered.left))}`}
              testID="cash-back-gathered"
            />
            {gathered.redeemed > 0 ? (
              <DetailRow
                label="Taken out"
                value={say(gathered.redeemed)}
                testID="cash-back-taken-out"
              />
            ) : null}
            <Text variant="caption" tone="faint">
              {`Worked out from purchases since ${formatShortDate(gathered.since, today)}. The card's own figure is the right one.`}
            </Text>
          </>
        ) : null}
      </Section>
      {opened ? (
        <CashBackSheet
          account={account}
          card={card}
          visible={editing}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}
