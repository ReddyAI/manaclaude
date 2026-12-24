import { createSampleData } from '@manaclaude/shared/sample';
import { accountHistory } from '../metrics';

const balance = (accountId: string, date: string, amount: number, currency = 'USD') => ({
  accountId,
  date,
  balance: amount,
  currency,
});

describe('accountHistory', () => {
  it("gives one account's balances oldest first, in its own currency", () => {
    const data = {
      ...createSampleData(),
      balanceHistory: [
        balance('a', '2026-03-01', 300),
        balance('b', '2026-01-15', 999),
        balance('a', '2026-01-01', 100),
        balance('a', '2026-02-01', 9_000, 'INR'),
      ],
    };
    expect(accountHistory(data, { id: 'a', currency: 'USD' })).toEqual([
      { date: '2026-01-01', value: 100 },
      { date: '2026-03-01', value: 300 },
    ]);
    expect(accountHistory(data, { id: 'nobody', currency: 'USD' })).toEqual([]);
  });

  it('has a line to draw for every sample account with a balance', () => {
    const data = createSampleData();
    const checking = data.accounts.find((a) => a.id === 'acc_checking')!;
    const points = accountHistory(data, checking);
    expect(points.length).toBeGreaterThan(10);
    expect(points.at(-1)!.value).toBe(checking.balance);
  });
});
