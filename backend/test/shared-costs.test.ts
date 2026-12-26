import { beforeEach, describe, expect, it } from 'vitest';
import {
  personOn,
  shareLines,
  sharedCosts,
  type FinanceDataset,
  type ShareSplit,
  type Transaction,
} from '@manaclaude/shared';
import { runAlerts } from '../src/ai/jobs/alerts';
import { runRecurringDetection } from '../src/ai/jobs/recurring';
import { runNightlyStep, type NightlyState } from '../src/nightly';
import { selectAll } from '../src/db/table';
import { recurringTable } from '../src/db/tables';
import { getTransaction } from '../src/services/transactions';
import { addAccount, addTxn, db, freshDb, spending, testEnv } from './helpers';
import { client } from './worker';

/**
 * Costs shared with other people, the way the app stores them: a split whose
 * other parts are transfers with a person's tag. Invented data only.
 */

beforeEach(freshDb);

const NOW = new Date('2026-11-02T06:32:00Z');
const { api } = client({ now: () => NOW });
const ANA = 'tag_person_ana';
const RAVI = 'tag_person_ravi';
const thirds: ShareSplit = {
  mine: 1,
  others: [
    { person: ANA, weight: 1 },
    { person: RAVI, weight: 1 },
  ],
};

async function addPeople() {
  for (const [id, name] of [
    [ANA, 'Ana'],
    [RAVI, 'Ravi'],
  ] as const)
    expect((await api('PUT', `/v1/tags/${id}`, { name, color: 'c1' })).status).toBe(201);
}

async function share(txn: Transaction, split = thirds) {
  const res = await api<{ parent: Transaction; children: Transaction[] }>(
    'POST',
    `/v1/transactions/${txn.id}/split`,
    {
      idempotencyKey: `share_${txn.id}`,
      lines: shareLines(txn, split, {
        nameOf: (id) => (id === ANA ? 'Ana' : 'Ravi'),
        othersCategoryId: 'cat_transfer',
      }),
    },
  );
  expect(res.status).toBe(201);
  return res.body;
}

/** The nightly work from start to finish. */
async function night() {
  for (let i = 0; i < 500; i += 1) {
    await runNightlyStep(testEnv, NOW, {
      now: () => NOW,
      fetch: async () => {
        throw new Error('Unexpected network');
      },
    });
    const row = await db.prepare('SELECT state FROM nightly_state').first<string>('state');
    if (row && (JSON.parse(row) as NightlyState).phase === 'done') return;
  }
  throw new Error('The nightly work did not finish.');
}

describe('a purchase shared with other people', () => {
  it('counts only your part, and their payment is no income', async () => {
    await addPeople();
    const card = await addAccount({ type: 'credit_card' });
    const bank = await addAccount({ type: 'checking' });
    const market = await addTxn(card, {
      amount: -10_000,
      date: '2026-10-20',
      rawName: 'CORNER MARKET',
      categoryId: 'cat_groceries',
    });
    const zelle = await addTxn(bank, {
      amount: 3_333,
      date: '2026-10-22',
      rawName: 'ZELLE FROM ANA',
    });
    const { children } = await share(market);
    expect(children.map((c) => [c.amount, c.kind, personOn(c)])).toEqual([
      [-3_334, 'regular', null],
      [-3_333, 'transfer', ANA],
      [-3_333, 'transfer', RAVI],
    ]);
    const paid = await api('PATCH', `/v1/transactions/${zelle.id}`, {
      kind: 'transfer',
      tagIds: [ANA],
      reviewed: true,
    });
    expect(paid.status).toBe(200);

    expect(await spending('2026-10-01', '2026-10-31')).toMatchObject({
      spending: 3_334,
      income: 0,
    });
    const data = (await api('GET', '/v1/dataset')).body as FinanceDataset;
    const { accounts } = sharedCosts(data.transactions, data.tags);
    expect(accounts.get(ANA)!.owes.size).toBe(0);
    expect(accounts.get(RAVI)!.owes).toEqual(new Map([['USD', 3_333]]));
  });

  it('never pairs their payment with money from another account of yours', async () => {
    await addPeople();
    const bank = await addAccount({ type: 'checking' });
    const savings = await addAccount({ type: 'savings' });
    const zelle = await addTxn(bank, {
      amount: 5_000,
      date: '2026-10-22',
      rawName: 'ZELLE FROM ANA',
      kind: 'transfer',
      tagIds: [ANA],
    });
    await addTxn(savings, { amount: -5_000, date: '2026-10-22', rawName: 'ZELLE TO LANDLORD' });
    expect((await api('POST', '/v1/transfer-links/run')).body).toMatchObject({
      linked: 0,
      suggested: 0,
      moneyBack: { linked: 0, suggested: 0 },
    });
    expect((await getTransaction(db, zelle.id))!.transferLinkId).toBeNull();
  });

  it.each(['asked for', 'at night'])(
    'is one charge to the bill finder and the alerts, %s',
    async (when) => {
      await addPeople();
      const bank = await addAccount({ type: 'checking' });
      const rents: Transaction[] = [];
      for (const date of ['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01'])
        rents.push(
          await addTxn(bank, {
            amount: -210_000,
            date,
            rawName: 'ZELLE PAYMENT TO PARKSIDE APTS',
            categoryId: 'cat_rent',
          }),
        );
      // Shared from October on.
      await share(rents[3]!);
      await share(rents[4]!);

      if (when === 'at night') await night();
      else {
        await runRecurringDetection(testEnv, undefined, '2026-11-02');
        await runAlerts(testEnv, '2026-11-02');
      }
      const items = await selectAll(db, recurringTable);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        expectedAmount: -210_000,
        frequency: 'monthly',
        isVariable: false,
        lastDate: '2026-11-01',
      });
      // No "charged twice" for two people's equal parts, no "price went down".
      expect((await db.prepare('SELECT type FROM alerts').all()).results).toEqual([]);
    },
  );
});
