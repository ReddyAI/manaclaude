import { useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  costsIn,
  formatComingDate,
  formatMoney,
  formatShortDate,
  maybePaidWith,
  monthOf,
  type PlannedCost,
  type Transaction,
  type YearMonth,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import { PressableRow } from '../../design/components/PressableRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { Amount } from '../currency/Amount';
import { savePlannedCost } from './actions';
import { PlannedCostSheet } from './PlannedCostSheet';

const NONE: readonly PlannedCost[] = [];

/** One-off costs you know are coming, set aside until you tick them off. */
export function PlannedCosts({ month }: { month: YearMonth }) {
  const { transactions } = useFinance();
  const { treatment } = useLookups();
  const today = useToday();
  const { plannedCosts = NONE } = useSettings();
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState<PlannedCost | null>(null);
  const opened = useOpened(open);
  const costs = useMemo(
    () =>
      costsIn(plannedCosts, month, today).map((cost) => ({
        cost,
        maybe: maybePaidWith(cost, transactions, treatment),
      })),
    [plannedCosts, month, today, transactions, treatment],
  );
  const edit = (cost: PlannedCost | null) => {
    setAbout(cost);
    setOpen(true);
  };
  return (
    <>
      <Section
        title="Planned costs"
        action="Add"
        onAction={() => edit(null)}
        actionTestID="planned-cost-add"
        testID="planned-costs"
      >
        {costs.length === 0 ? (
          <Text variant="body" tone="muted" style={styles.empty} testID="planned-costs-none">
            A trip, a present, a repair: the plan keeps the money for it aside.
          </Text>
        ) : (
          costs.map(({ cost, maybe }) => (
            <CostRow key={cost.id} cost={cost} maybe={maybe} onEdit={() => edit(cost)} />
          ))
        )}
      </Section>
      {opened ? (
        <PlannedCostSheet
          cost={about}
          maybe={costs.find((c) => c.cost.id === about?.id)?.maybe ?? null}
          startOn={month === monthOf(today) ? '' : `${month}-01`}
          visible={open}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function CostRow({
  cost,
  maybe,
  onEdit,
}: {
  cost: PlannedCost;
  maybe: Transaction | null;
  onEdit: () => void;
}) {
  const today = useToday();
  const paid = cost.paid ?? false;
  const when = paid
    ? 'Paid'
    : cost.date < today
      ? `Was due ${formatShortDate(cost.date, today)}`
      : formatComingDate(cost.date, today);
  const note = maybe
    ? `Paid already? ${maybe.name}, ${formatMoney(Math.abs(maybe.amount), maybe.currency)}`
    : when;
  return (
    <View style={styles.row}>
      <IconButton
        icon={paid ? 'circle-check' : 'circle'}
        tone={paid ? 'income' : 'muted'}
        accessibilityLabel={paid ? `${cost.name} is not paid yet` : `${cost.name} is paid`}
        onPress={() => {
          haptic('confirm');
          savePlannedCost({ ...cost, paid: !paid });
        }}
        testID={`planned-cost-tick-${cost.id}`}
      />
      <PressableRow
        onPress={onEdit}
        pressHaptic="tap"
        accessibilityLabel={`${cost.name}, ${note}`}
        style={styles.main}
        testID={`planned-cost-${cost.id}`}
      >
        <View style={styles.text}>
          <Text variant="bodyStrong" tone={paid ? 'muted' : 'default'} numberOfLines={1}>
            {cost.name}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={2}>
            {note}
          </Text>
        </View>
        <Amount
          amount={cost.amount}
          currency={cost.currency}
          tone={paid ? 'muted' : 'default'}
          format={{ cents: 'auto' }}
        />
      </PressableRow>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  empty: { paddingHorizontal: theme.space.lg, paddingBottom: theme.space.lg },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: theme.space.sm },
  main: {
    flex: 1,
    minHeight: theme.size.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingLeft: theme.space.xs,
    paddingRight: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  text: { flex: 1, gap: theme.space.xxs },
}));
