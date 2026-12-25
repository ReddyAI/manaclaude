import { useMemo, useState } from 'react';
import {
  billNames,
  formatMoney,
  NO_SHARING,
  ruleForBill,
  type MinorUnits,
  type RecurringItem,
} from '@manaclaude/shared';
import { IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { SheetRows } from '../../design/components/SheetActions';
import { useOpened } from '../../design/useOpened';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { RuleSheet } from './RuleSheet';
import { splitText } from './sharing';

/** On a bill or subscription: how it is shared, or a way to start sharing it. */
export function BillSharing({
  item,
  mine,
}: {
  item: RecurringItem;
  /** Your part, when it is shared. */
  mine: MinorUnits | undefined;
}) {
  const { transactions } = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const { sharing = NO_SHARING } = useSettings();
  const [open, setOpen] = useState(false);
  const opened = useOpened(open);
  const name = useMemo(
    () => billNames([item], transactions).get(item.id) ?? item.name,
    [item, transactions],
  );
  if (item.kind === 'income' || item.kind === 'transfer') return null;
  const rule = ruleForBill(item, name, sharing.rules, today);
  const nameOf = (person: string) => lookups.shared.people.get(person)?.name ?? 'Someone';
  return (
    <>
      <SheetRows>
        <ListRow
          title={rule ? 'Shared' : 'Share this bill'}
          subtitle={
            rule
              ? [
                  splitText(rule.split, nameOf),
                  mine === undefined ? null : `yours ${formatMoney(Math.abs(mine), item.currency)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'With roommates or friends, every time it is charged'
          }
          leading={<IconBadge icon="users" color="c5" size="sm" />}
          showChevron
          onPress={() => setOpen(true)}
          testID="bill-sharing"
        />
      </SheetRows>
      {opened ? (
        <RuleSheet
          rule={rule}
          shop={rule ? undefined : name}
          visible={open}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
