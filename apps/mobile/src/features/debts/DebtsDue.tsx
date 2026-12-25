import { formatComingDate, formatShortDate } from '@manaclaude/shared';
import { Badge } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import type { Debt, OpenDebt } from '../../data/debts';
import { useToday } from '../../data/selectors';
import { goTo } from '../../navigation/navigate';
import { DebtAmount } from './DebtAmount';

const hasDue = (d: Debt): d is OpenDebt => d.due !== null && d.bill === null;

/**
 * Cards and loans under the bills: when each is due and whether this month's
 * payment came in. One that a bill stands for is with the bills already.
 */
export function DebtsDue({ debts }: { debts: readonly Debt[] }) {
  const today = useToday();
  const list = debts.filter(hasDue).sort((a, b) => a.due.date.localeCompare(b.due.date));
  if (list.length === 0) return null;
  return (
    <Section
      title="Cards and loans"
      caption="Not part of the totals above: what you bought with them counts already."
      action="Payoff plan"
      onAction={() => goTo('/networth/debts')}
      actionTestID="debts-due-plan"
      testID="debts-due"
    >
      {list.map((d) => {
        const { account, due, terms } = d;
        return (
          <ListRow
            key={account.id}
            title={account.name}
            subtitle={
              due.state === 'late'
                ? `Was due ${formatShortDate(due.date, today)}, no payment yet`
                : `Due ${formatComingDate(due.date, today)}${terms.autopay ? ', paid automatically' : ''}`
            }
            leading={<IconBadge icon="credit-card" color="c6" />}
            trailing={
              due.state === 'paid' ? (
                <Badge label="Paid" tone="income" align="end" />
              ) : (
                <DebtAmount debt={d} />
              )
            }
            onPress={() => goTo(`/accounts/${account.id}`)}
            testID={`debt-due-${account.id}`}
          />
        );
      })}
    </Section>
  );
}
