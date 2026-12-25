import { describe, expect, it } from 'vitest';
import { cleanMerchantName, isVenmoCsv, parseVenmoCsv } from '../src';

/** The columns of today's download. The first one has no name. */
const COLUMNS =
  ',ID,Datetime,Type,Status,Note,From,To,Amount (total),Amount (tip),Amount (tax),Amount (fee),Tax Rate,Tax Exempt,Funding Source,Destination,Beginning Balance,Ending Balance,Statement Period Venmo Fees,Terminal Location,Year to Date Venmo Fees,Disclaimer';
const ME = 'Sam Sample';

interface Entry {
  id?: string;
  at?: string;
  type?: string;
  status?: string;
  note?: string;
  from?: string;
  to?: string;
  total: string;
  fee?: string;
  source?: string;
  destination?: string;
}

const quoted = (text = '') => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** A made-up statement in the layout of Venmo's download. */
function statement(entries: Entry[], balances: [string, string] | null = null): string {
  const names = COLUMNS.split(',');
  const line = (cells: Record<string, string | undefined>) =>
    names.map((n) => quoted(cells[n])).join(',');
  return [
    'Account Statement - (@sam-sample),,,',
    'Account Activity,,,',
    COLUMNS,
    ...(balances ? [line({ 'Beginning Balance': balances[0] })] : []),
    ...entries.map((e, i) =>
      line({
        ID: e.id ?? String(4_000_000_000_000 + i),
        Datetime: e.at ?? '2026-11-10T18:00:00',
        Type: e.type ?? 'Payment',
        Status: e.status ?? 'Complete',
        Note: e.note,
        From: e.from,
        To: e.to,
        'Amount (total)': e.total,
        'Amount (fee)': e.fee,
        'Funding Source': e.source,
        Destination: e.destination,
      }),
    ),
    ...(balances
      ? [
          line({
            'Ending Balance': balances[1],
            'Statement Period Venmo Fees': '$0.00',
            Disclaimer: 'In case of errors, "call us",\nor write.',
          }),
        ]
      : []),
  ].join('\n');
}

const paid = (more: Partial<Entry> = {}): Entry => ({
  from: ME,
  to: 'Priya Nair',
  note: 'Pizza night',
  total: '- $23.40',
  source: 'Venmo balance',
  ...more,
});

describe('recognising a Venmo statement', () => {
  it('knows its columns below the title, today and before', () => {
    expect(isVenmoCsv(statement([paid()]))).toBe(true);
    expect(
      isVenmoCsv(
        'Account Statement\nAccount Activity\n ID,Datetime,Type,Status,Note,From,To,Amount (total),Amount (fee),Funding Source,Destination\n',
      ),
    ).toBe(true);
  });

  it('leaves other files alone', () => {
    expect(isVenmoCsv('Date,Description,Amount\n2026-11-10,VENMO PAYMENT,-23.40')).toBe(false);
    expect(isVenmoCsv('')).toBe(false);
  });
});

describe('reading a Venmo statement', () => {
  it('names the person or the shop, whoever started it', () => {
    const { rows, errors } = parseVenmoCsv(
      statement([
        paid(),
        { from: 'Alex Kim', to: ME, note: 'Gas', total: '+ $15.00', destination: 'Venmo balance' },
        // They asked, you paid.
        paid({ type: 'Charge', from: 'Dev Rao', to: ME, note: 'Wifi, November' }),
        // You asked, they paid.
        { type: 'Charge', from: ME, to: 'Kiran Shah', note: 'Rent', total: '+ $1,250.00' },
        { type: 'Merchant Transaction', from: ME, to: 'Corner Tacos', total: '- $9.75' },
        { type: 'Merchant Transaction', from: 'Corner Tacos', to: ME, total: '+ $9.75' },
      ]),
    );
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.name, r.rawName, r.amount, r.notes])).toEqual([
      ['Priya Nair', 'Venmo to Priya Nair', -2340, 'Pizza night'],
      ['Alex Kim', 'Venmo from Alex Kim', 1500, 'Gas'],
      ['Dev Rao', 'Venmo to Dev Rao', -2340, 'Wifi, November'],
      ['Kiran Shah', 'Venmo from Kiran Shah', 125_000, 'Rent'],
      ['Corner Tacos', 'Venmo to Corner Tacos', -975, null],
      ['Corner Tacos', 'Venmo from Corner Tacos', 975, null],
    ]);
    expect(rows[0]).toMatchObject({
      accountName: 'Venmo',
      currency: 'USD',
      externalId: 'venmo:4000000000000',
      kindHint: null,
      transferHint: false,
    });
    expect(rows.every((r) => !r.paidWith && !r.also)).toBe(true);
    // Every row has a number of its own to be kept or left out by.
    expect(new Set(rows.map((r) => r.line)).size).toBe(rows.length);
  });

  it('takes the day it was where you are', () => {
    const late = statement([paid({ at: '2026-12-01T03:30:00' })]);
    expect(parseVenmoCsv(late, { timeZone: 'America/Chicago' }).rows[0]!.date).toBe('2026-11-30');
    expect(parseVenmoCsv(late, { timeZone: 'Asia/Kolkata' }).rows[0]!.date).toBe('2026-12-01');
    expect(parseVenmoCsv(late, { timeZone: 'Nowhere/Else' }).rows[0]!.date).toBe('2026-12-01');
    expect(parseVenmoCsv(late).rows[0]!.date).toBe('2026-12-01');
  });

  it('marks money moved to and from your bank as a transfer', () => {
    const { rows } = parseVenmoCsv(
      statement([
        {
          type: 'Standard Transfer',
          status: 'Issued',
          total: '- $300.00',
          destination: 'Sample Bank Checking *4321',
        },
        { type: 'Add Funds', total: '+ $50.00', source: 'Sample Bank Checking *4321' },
        { type: 'Standard Transfer', status: 'Issued', total: '- $5.00' },
      ]),
    );
    expect(rows.map((r) => [r.name, r.amount, r.kindHint, r.transferHint, r.paidWith])).toEqual([
      ['Transfer to Sample Bank Checking *4321', -30_000, 'transfer', true, undefined],
      ['Transfer from Sample Bank Checking *4321', 5000, 'transfer', true, undefined],
      ['Transfer to your bank', -500, 'transfer', true, undefined],
    ]);
  });

  it('tells which payments a bank or card made by itself, and keeps them out of the balance', () => {
    const { rows, check } = parseVenmoCsv(
      statement(
        [
          paid({ source: 'Visa Debit *1559' }),
          paid({ total: '- $10.30', fee: '$0.30', source: 'Mastercard *2222' }),
          paid({ total: '- $4.00' }),
        ],
        ['$20.00', '$16.00'],
      ),
    );
    expect(rows[0]).toMatchObject({
      amount: -2340,
      paidWith: 'Visa Debit *1559',
      also: [
        {
          part: 'bank',
          amount: 2340,
          name: 'Transfer from Visa Debit *1559',
          kindHint: 'transfer',
        },
      ],
    });
    // The card lists one charge with the fee in it.
    expect(rows[1]).toMatchObject({
      amount: -1030,
      notes: 'Pizza night\n\nIncludes a fee of $0.30.',
      also: [{ part: 'bank', amount: 1030 }],
    });
    expect(rows[2]).toMatchObject({ amount: -400 });
    expect(check).toEqual({
      openingBalance: 2000,
      closingBalance: 1600,
      computedClosing: 1600,
      balances: true,
    });
  });

  it.each([
    ['inside the total', '$100.00', -9825],
    ['on top of the total', '$98.25', -10_000],
  ])('books a fee %s apart, going by the balances', (_, closing, sent) => {
    const { rows, check, accounts } = parseVenmoCsv(
      statement(
        [
          {
            type: 'Instant Transfer',
            total: '- $100.00',
            fee: '$1.75',
            destination: 'Visa Debit *1559',
          },
        ],
        ['$200.00', closing],
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount: sent,
      also: [{ part: 'fee', amount: -175, name: 'Venmo fee', categoryName: 'Fees' }],
    });
    expect(check!.balances).toBe(true);
    expect(accounts).toMatchObject([
      {
        name: 'Venmo',
        type: 'checking',
        balance: check!.closingBalance,
        balanceDate: '2026-11-10',
      },
    ]);
  });

  it('leaves out what never went through and says how many', () => {
    const { rows, warnings } = parseVenmoCsv(
      statement([
        paid(),
        paid({ status: 'Pending' }),
        paid({ status: 'Cancelled' }),
        paid({ status: 'Expired' }),
      ]),
    );
    expect(rows).toHaveLength(1);
    expect(warnings).toEqual(["3 payments didn't go through, or haven't yet, and are left out."]);
  });

  it('says when the balances do not add up, and when there are none', () => {
    const off = parseVenmoCsv(statement([paid()], ['$20.00', '$99.00']));
    expect(off.check).toMatchObject({ balances: false, computedClosing: -340 });
    const none = parseVenmoCsv(statement([paid()]));
    expect(none.check).toBeNull();
    expect(none.accounts[0]).toMatchObject({ balance: null });
  });

  it('reports a line it cannot read and gives the dates it covers', () => {
    const { rows, errors, periodStart, periodEnd } = parseVenmoCsv(
      statement([
        paid({ at: '2026-11-22T12:00:00' }),
        paid({ at: 'yesterday' }),
        paid({ at: '2026-11-02T12:00:00' }),
      ]),
    );
    expect(rows).toHaveLength(2);
    expect(errors).toEqual([{ line: 5, message: 'Missing or unreadable date or amount.' }]);
    expect([periodStart, periodEnd]).toEqual(['2026-11-02', '2026-11-22']);
  });

  it('is an empty file when nothing happened that month', () => {
    const { rows, accounts, check } = parseVenmoCsv(statement([], ['$12.00', '$12.00']));
    expect(rows).toEqual([]);
    expect(accounts).toEqual([]);
    expect(check).toMatchObject({ balances: true });
  });
});

it('calls the person the same whichever way the money went', () => {
  expect(cleanMerchantName('Venmo to Priya Nair')).toBe('Priya Nair');
  expect(cleanMerchantName('Venmo from Priya Nair')).toBe('Priya Nair');
});
