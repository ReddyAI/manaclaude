import { useState } from 'react';
import { formatMoney, formatShortDate } from '@manaclaude/shared';
import { Section } from '../../design/components/Section';
import { useOpened } from '../../design/useOpened';
import { useDebts } from '../../data/debts';
import { useToday } from '../../data/selectors';
import { goTo } from '../../navigation/navigate';
import { DetailRow } from '../transactions/DetailRow';
import { dueText, rateText } from './debtText';
import { DebtTermsSheet } from './DebtTermsSheet';

/** On the page of a card or a loan: when it is due, the least it takes and what it costs. */
export function DebtSection({ accountId }: { accountId: string }) {
  const debt = useDebts().find((d) => d.account.id === accountId);
  const today = useToday();
  const [editing, setEditing] = useState(false);
  const opened = useOpened(editing);
  if (!debt) return null;
  const { account, facts, terms, bill, due } = debt;
  const edit = () => setEditing(true);
  const say = (amount: number) => formatMoney(amount, account.currency);
  const { statement } = facts;
  const left = due?.statementLeft;
  const how = [
    terms.paidInFull ? 'In full' : null,
    terms.autopay ? (terms.paidInFull ? 'automatically' : 'Automatically') : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <>
      <Section title="Paying it" testID="debt-section">
        <DetailRow
          label="Due"
          value={dueText(debt, today)}
          empty="Add the day"
          tone={due?.state === 'late' ? 'danger' : 'default'}
          onPress={edit}
          testID="debt-due"
        />
        <DetailRow
          label="Smallest payment"
          value={facts.minimum === null ? null : say(facts.minimum)}
          empty="Add the amount"
          onPress={edit}
          testID="debt-least"
        />
        {statement ? (
          <DetailRow
            label="Last statement"
            value={[
              `${say(statement.balance)} on ${formatShortDate(statement.date, today)}`,
              left === undefined || left === null || left === statement.balance
                ? null
                : left === 0
                  ? 'paid'
                  : `${say(left)} left`,
            ]
              .filter(Boolean)
              .join(', ')}
            testID="debt-statement"
          />
        ) : null}
        <DetailRow
          label="Interest"
          value={facts.rate === null ? null : `${rateText(facts.rate)} a year`}
          empty="Add the rate"
          onPress={edit}
          testID="debt-interest"
        />
        {how ? <DetailRow label="You pay it" value={how} onPress={edit} testID="debt-how" /> : null}
        {bill ? (
          <DetailRow
            label="On Recurring as"
            value={bill.name}
            onPress={() => goTo(`/recurring/${bill.id}`)}
            action="Open"
            testID="debt-bill"
          />
        ) : null}
        <DetailRow
          label="Payoff plan"
          value="See when it's gone"
          onPress={() => goTo('/networth/debts')}
          action="Open"
          testID="debt-plan"
        />
      </Section>
      {opened ? (
        <DebtTermsSheet debt={debt} visible={editing} onClose={() => setEditing(false)} />
      ) : null}
    </>
  );
}
