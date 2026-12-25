import { formatMoney, formatShortDate, type InvestmentActivity } from '@manaclaude/shared';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { useToday } from '../../data/selectors';
import { Amount } from '../currency/Amount';
import { activityText, KIND_LOOK, kindOf } from './activityText';

/** One buy, sale, dividend or other movement in an investment account. */
export function ActivityRow({
  activity: a,
  symbol,
  accountName,
  onPress,
}: {
  activity: InvestmentActivity;
  symbol?: string;
  accountName?: string;
  onPress?: () => void;
}) {
  const today = useToday();
  const { title, detail } = activityText(a, symbol);
  return (
    <ListRow
      title={title}
      subtitle={[
        formatShortDate(a.date, today),
        detail,
        a.fees > 0 ? `${formatMoney(a.fees, a.currency)} in fees` : null,
        accountName,
      ]
        .filter(Boolean)
        .join(' · ')}
      subtitleLines={2}
      leading={<IconBadge {...KIND_LOOK[kindOf(a.type)]} />}
      trailing={
        a.amount === 0 ? undefined : (
          <Amount
            amount={kindOf(a.type) === 'buys' ? Math.abs(a.amount) : a.amount}
            currency={a.currency}
            date={a.date}
            colorize={kindOf(a.type) === 'buys' ? 'none' : 'flow'}
          />
        )
      }
      onPress={onPress}
      testID={`activity-${a.id}`}
    />
  );
}
