import { act, renderHook } from '@testing-library/react-native';
import { addDays, todayLocal } from '@manaclaude/shared';
import { getFinance, setFinance, updateFinance } from '../../../data/store';
import { setReviewed } from '../../transactions/actions';
import { useHome } from '../useHome';

const start = getFinance();
beforeEach(() => setFinance(start));

describe("Home's numbers", () => {
  it('stay the same object when a transaction is only checked off', async () => {
    const { result } = await renderHook(() => useHome());
    const before = result.current;
    const first = before.queue[0]!;
    await act(() => setReviewed(first.txn.id, true));
    expect(result.current.queue.map((i) => i.key)).toEqual(before.queue.slice(1).map((i) => i.key));
    expect(result.current.numbers).toBe(before.numbers);
  });

  it('list a card to pay in the next two weeks, without counting it as a bill', async () => {
    const { result } = await renderHook(() => useHome());
    const before = result.current.numbers;
    expect(before.debts).toEqual([]);
    const due = addDays(todayLocal(), 4);
    await act(() =>
      updateFinance((d) => ({
        ...d,
        accounts: d.accounts.map((a) =>
          a.id === 'acc_card_cashback' ? { ...a, nextPaymentDue: due } : a,
        ),
      })),
    );
    const { debts, upcoming, upcomingTotal } = result.current.numbers;
    expect(debts.map((d) => [d.account.id, d.due.date])).toEqual([['acc_card_cashback', due]]);
    expect(upcoming).toEqual(before.upcoming);
    expect(upcomingTotal).toBe(before.upcomingTotal);
  });

  it('change when money does', async () => {
    const { result } = await renderHook(() => useHome());
    const before = result.current.numbers;
    const spent = result.current.recent.find((t) => t.amount < 0 && !t.excluded)!;
    await act(() =>
      updateFinance((d) => ({
        ...d,
        transactions: d.transactions.map((t) =>
          t.id === spent.id ? { ...t, amount: t.amount - 50_00 } : t,
        ),
      })),
    );
    expect(result.current.numbers).not.toBe(before);
    expect(result.current.numbers.spending.summary.spending).toBeGreaterThan(
      before.spending.summary.spending,
    );
  });
});
