import type { AccountHistory, BankBackfillRow } from '@manaclaude/shared';
import {
  addedText,
  backfillErrorText,
  fetchOptions,
  fetchPath,
  groupRows,
  heldText,
  isLostAnswer,
  isMonth,
  summaryText,
  totalsOf,
} from '../backfillModel';

/** Fetching one saved month from the bank: the pure parts. Invented data only. */

const TODAY = '2026-11-05';
const bank = { type: 'checking' as const, connectionId: 'conn_a' };
const simplefin = { connectorId: 'simplefin' };

function saved(months: string[], status: 'unknown' | 'unavailable' = 'unknown'): AccountHistory {
  return {
    accountId: 'acc_a',
    effective: { cutoff: '2026-12-01', replacementMonths: months, origin: 'default' },
    periods: [],
    coverage: { status, complete: false, message: 'Not established.' },
  };
}

const row = (
  externalId: string,
  date: string,
  amount: number,
  disposition: BankBackfillRow['disposition'] = 'new',
  currency = 'USD',
  name = 'Invented shop',
): BankBackfillRow => ({ externalId, date, amount, currency, name, disposition });

describe('which saved months can be fetched', () => {
  it('offers saved months that are over, newest first, and names the ones still running', () => {
    const o = fetchOptions(bank, simplefin, saved(['2024-02', '2026-11', '2025-01']), TODAY);
    expect(o.months).toEqual(['2025-01', '2024-02']);
    expect(o.waiting).toEqual(['2026-11']);
    expect(o.blocked).toBeNull();
    expect(o.provider).toBe('SimpleFIN');
    expect(o.canFetch).toBe(true);
  });

  it('works for Sophtron too', () => {
    const o = fetchOptions(bank, { connectorId: 'sophtron' }, saved(['2025-03']), TODAY);
    expect(o.months).toEqual(['2025-03']);
    expect(o.canFetch).toBe(true);
  });

  it('says a connector that cannot fetch old months should use statements, only when months are saved', () => {
    const o = fetchOptions(bank, { connectorId: 'plaid' }, saved(['2025-03']), TODAY);
    expect(o.months).toEqual([]);
    expect(o.canFetch).toBe(false);
    expect(o.blocked).toMatch(/^Plaid Trial can't fetch past months\. .*statement/);
    const none = fetchOptions(bank, { connectorId: 'plaid' }, saved([]), TODAY);
    expect(none.blocked).toBeNull();
    expect(none.canFetch).toBe(false);
  });

  it('offers nothing while the connection needs repair (the card already says so)', () => {
    const o = fetchOptions(bank, simplefin, saved(['2025-03'], 'unavailable'), TODAY);
    expect(o.months).toEqual([]);
    expect(o.blocked).toBeNull();
    expect(o.canFetch).toBe(false);
  });

  it('says so when the connection is not in the data yet', () => {
    const o = fetchOptions(bank, undefined, saved(['2025-03']), TODAY);
    expect(o.months).toEqual([]);
    expect(o.blocked).toMatch(/isn't in the data on this phone yet/);
  });

  it('offers nothing for accounts no policy governs, or with nothing saved', () => {
    const cash = { type: 'cash' as const, connectionId: null };
    expect(fetchOptions(cash, undefined, saved(['2025-03']), TODAY).months).toEqual([]);
    const brokerage = { type: 'brokerage' as const, connectionId: 'conn_a' };
    expect(fetchOptions(brokerage, simplefin, saved(['2025-03']), TODAY).months).toEqual([]);
    expect(fetchOptions(bank, simplefin, undefined, TODAY)).toMatchObject({
      months: [],
      canFetch: true,
    });
    const monefyOnly: AccountHistory = { ...saved([]), effective: null };
    expect(fetchOptions(bank, simplefin, monefyOnly, TODAY).months).toEqual([]);
  });

  it('ignores anything that is not a calendar month', () => {
    expect(
      fetchOptions(bank, simplefin, saved(['2025-13', 'May', '2025-04']), TODAY).months,
    ).toEqual(['2025-04']);
    expect(isMonth('2025-00')).toBe(false);
    expect(isMonth('2025-12')).toBe(true);
  });

  it('builds the screen address', () => {
    expect(fetchPath('acc a/1', '2025-04')).toBe(
      '/history/fetch?account=acc%20a%2F1&month=2025-04',
    );
  });
});

describe('the preview in words', () => {
  it('groups rows by what happens to them, newest first', () => {
    const g = groupRows([
      row('a', '2025-04-02', -500),
      row('b', '2025-04-20', -700),
      row('c', '2025-04-03', -900, 'existing'),
      row('d', '2025-04-03', -100, 'possible_duplicate'),
    ]);
    expect(g.new.map((r) => r.externalId)).toEqual(['b', 'a']);
    expect(g.existing.map((r) => r.externalId)).toEqual(['c']);
    expect(g.possible_duplicate.map((r) => r.externalId)).toEqual(['d']);
    expect(g.bank_review).toEqual([]);
    expect(g.currency_mismatch).toEqual([]);
  });

  it('totals money in and out per currency as positive numbers', () => {
    expect(
      totalsOf([
        row('a', '2025-04-02', -500),
        row('b', '2025-04-03', 12_000),
        row('c', '2025-04-04', -250),
      ]),
    ).toEqual([{ currency: 'USD', count: 3, inflow: 12_000, outflow: 750 }]);
    expect(
      totalsOf([
        row('a', '2025-04-02', -500, 'new', 'INR'),
        row('b', '2025-04-02', 1, 'new', 'EUR'),
      ]).map((t) => t.currency),
    ).toEqual(['EUR', 'INR']);
  });

  it('says what the bank sent, and that an empty answer proves nothing', () => {
    expect(summaryText({ rows: [] }, '2025-04')).toMatch(
      /^The bank sent no posted transactions for April 2025\. .*can't tell which\. .*statement/,
    );
    expect(
      summaryText(
        { rows: [row('a', '2025-04-02', -1), row('b', '2025-04-02', -2, 'existing')] },
        '2025-04',
      ),
    ).toBe('The bank sent 2 posted transactions for April 2025: 1 new, 1 not added.');
    expect(summaryText({ rows: [row('a', '2025-04-02', -1)] }, '2025-04')).toBe(
      'The bank sent 1 posted transaction for April 2025: 1 new, 0 not added.',
    );
  });

  it('explains each kind of held row, singular and plural', () => {
    expect(heldText('possible_duplicate', 1, 'USD')).toMatch(/^1 looks like .* It is not added\./);
    expect(heldText('possible_duplicate', 2, 'USD')).toMatch(
      /^2 look like .* They are not added\./,
    );
    expect(heldText('currency_mismatch', 1, 'INR')).toBe(
      "1 is not in INR, this account's currency, so it is not added.",
    );
    expect(heldText('bank_review', 3, 'USD')).toMatch(
      /^3 were already held for you in Bank reviews/,
    );
    expect(heldText('existing', 2, 'USD')).toBe('2 are already saved from this connection.');
  });

  it('says what was added', () => {
    expect(addedText(2, '2025-04', 'Everyday Checking')).toMatch(
      /^Added 2 transactions from the bank to Everyday Checking for April 2025\./,
    );
    expect(addedText(1, '2025-04', 'X')).toMatch(/^Added 1 transaction from/);
    expect(addedText(0, '2025-04', 'X')).toMatch(/^Nothing new was added/);
  });
});

describe('answers that may or may not have been saved', () => {
  it('treats no answer, a timeout and an unexplained 5xx as lost', () => {
    expect(isLostAnswer(0, 'offline')).toBe(true);
    expect(isLostAnswer(-1, '')).toBe(true);
    expect(isLostAnswer(500, 'internal')).toBe(true);
    expect(isLostAnswer(502, 'error')).toBe(true);
  });

  it('trusts the refusals the backend gives on purpose', () => {
    expect(isLostAnswer(0, 'superseded')).toBe(false);
    expect(isLostAnswer(503, 'maintenance')).toBe(false);
    expect(isLostAnswer(502, 'provider_error')).toBe(false);
    expect(isLostAnswer(503, 'not_configured')).toBe(false);
    expect(isLostAnswer(409, 'backfill_changed')).toBe(false);
    expect(isLostAnswer(400, 'invalid_backfill_month')).toBe(false);
  });

  it('turns every documented refusal into plain words', () => {
    const t = (status: number, code: string) =>
      backfillErrorText(status, code, 'From the backend.', '2025-04');
    expect(t(409, 'backfill_changed')).toMatch(/^The bank's answer or your history changed/);
    expect(t(409, 'history_policy_changed')).toBe(t(409, 'backfill_changed'));
    expect(t(400, 'invalid_backfill_month')).toMatch(/^April 2025 isn't a saved month/);
    expect(t(400, 'unsupported_backfill')).toMatch(/import the bank's statement for April 2025/i);
    expect(t(409, 'backfill_unavailable')).toMatch(/still syncing or needs repair/);
    expect(t(400, 'backfill_too_large')).toMatch(/more transactions than one save can take/);
    expect(t(503, 'maintenance')).toMatch(/paused for a backup or an update/);
    expect(t(502, 'provider_error')).toBe('From the backend. Nothing was saved.');
    expect(t(429, 'rate_limited')).toBe('From the backend. Nothing was saved.');
    expect(t(409, 'needs_repair')).toBe('From the backend. Nothing was saved.');
    expect(t(404, 'not_found')).toBe('This account is no longer on your backend.');
    expect(t(400, 'validation')).toBe('From the backend.');
  });
});
