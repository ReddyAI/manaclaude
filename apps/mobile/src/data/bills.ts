import {
  billCharges,
  billsNow,
  type BillCharges,
  type FinanceDataset,
  type RecurringItem,
} from '@manaclaude/shared';
import { memoOn } from './memo';
import { useFinanceSelector } from './store';

/** Bills, subscriptions and pay as they are now, and what each was charged. */
export interface Bills {
  items: readonly RecurringItem[];
  charges: BillCharges;
}

/**
 * The backend ties charges to their bills at night. Until then, one that came
 * in today counts here already: the bill is paid, and its next date and amount
 * follow from it. Screens read bills from here, never from the data itself.
 */
export function billsOf(data: FinanceDataset): Bills {
  return memoOn(data.transactions, 'bills', data.recurring, () => {
    const charges = billCharges(data.recurring, data.transactions);
    return { items: billsNow(data.recurring, charges), charges };
  });
}

export function useBills(): Bills {
  return useFinanceSelector(billsOf);
}
