import { formatMoney, type CurrencyCode, type MinorUnits } from '@manaclaude/shared';
import { Card } from '../../design/components/Card';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { goTo } from '../planning/navigate';

/** The way from Home to the cash-flow report, with this month's income and spending. */
export function CashFlowEntry({
  income,
  spending,
  currency,
}: {
  income: MinorUnits;
  spending: MinorUnits;
  currency: CurrencyCode;
}) {
  const fmt = (v: number) => formatMoney(v, currency, { cents: 'never' });
  return (
    <Card padding="none" onPress={() => goTo('/reports')} accessibilityLabel="Cash flow report">
      <ListRow
        title="Cash flow"
        subtitle={`${fmt(income)} in, ${fmt(spending)} out this month`}
        leading={<IconBadge icon="arrow-left-right" color="c3" />}
        showChevron
        testID="cash-flow-entry"
      />
    </Card>
  );
}
