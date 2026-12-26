import { beforeEach, describe, expect, it } from 'vitest';
import type { Account, Settings, Transaction } from '@manaclaude/shared';
import { lookUp, lookupSchema, openBooks } from '../src/ai/lookups';
import { getSettings, updateSettings } from '../src/services/settings';
import { addAccount, addTxn, db, freshDb } from './helpers';
import { connect, getAccessToken, json } from './mcp-client';
import { client } from './worker';

/** What needs a look, as the assistant and Claude hear it. Invented data only. */

beforeEach(freshDb);

let card: Account;
let checking: Account;
const now = new Date();
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
const day = (n: number) => daysAgo(n).slice(0, 10);

beforeEach(async () => {
  card = await addAccount({ type: 'credit_card', name: 'Blue card' });
  checking = await addAccount({ type: 'checking', name: 'Checking' });
});

const buy = (over: Partial<Transaction> = {}, account = card) =>
  addTxn(account, {
    amount: -12_00,
    date: day(5),
    createdAt: daysAgo(5),
    name: 'Corner Market',
    rawName: 'CORNER MARKET 12',
    categoryId: 'cat_groceries',
    categorySource: 'rule',
    ...over,
  });

interface Shown {
  waiting: number;
  transactions: { id: string; whyAsked: string }[];
}
/** One sign-in a test, as Claude has one for a conversation. */
let signedIn: ReturnType<typeof connect> | undefined;
beforeEach(() => {
  signedIn = undefined;
});
async function claude(args: object = {}): Promise<Shown> {
  const { raw } = client();
  signedIn ??= getAccessToken(raw).then((token) => connect(raw, token));
  const mcp = await signedIn;
  return json(
    await mcp.callTool({ name: 'search_transactions', arguments: { toReview: true, ...args } }),
  ) as unknown as Shown;
}
async function assistant() {
  const books = await openBooks(db, await getSettings(db), day(0));
  return lookUp(books, lookupSchema.parse({ kind: 'review' }));
}

describe('what needs a look', () => {
  it('is the unclear ones only, each with why it is asked', async () => {
    await buy({ name: 'Harbor Books', amount: -20_00 });
    const none = await buy({ name: 'SQ 123', amount: -31_00, categoryId: null });
    const guess = await buy({
      name: 'Pho Corner',
      amount: -18_00,
      categorySource: 'ai',
      aiCategoryConfidence: 0.7,
    });
    const first = await buy({ date: day(4) });
    const second = await buy({ date: day(3) });
    const credit = await buy({
      name: 'Statement credit',
      rawName: 'STATEMENT CREDIT',
      amount: 10_00,
      categoryId: null,
    });
    // Tonight's sorting comes first for this one.
    await buy({ name: 'Brand New', amount: -9_00, categoryId: null, createdAt: daysAgo(0) });
    await buy({ name: 'Seen', amount: -8_00, categoryId: null, reviewed: true });

    const shown = await claude();
    expect(shown.waiting).toBe(4);
    expect(new Map(shown.transactions.map((t) => [t.id, t.whyAsked]))).toEqual(
      new Map([
        [second.id, expect.stringMatching(/^Charged twice\? \$12\.00 went here on /)],
        [none.id, 'It has no category yet.'],
        [guess.id, 'The AI is only 70% sure of the category.'],
        [credit.id, 'Money came in that fits no purchase by itself.'],
      ]),
    );
    expect(shown.transactions[0]!.id).toBe(second.id);
    expect(shown.transactions.some((t) => t.id === first.id)).toBe(false);
    expect((await claude({ query: 'pho' })).transactions).toHaveLength(1);
    expect((await claude({ accountId: 'Checking' })).transactions).toEqual([]);

    const said = await assistant();
    expect(said.label).toBe('Transactions to review');
    expect(said.filter).toEqual({ flags: ['unreviewed'] });
    expect(said.found).toMatch(/^4 to look at\./);
    expect(said.found).toContain('| It has no category yet.');
  });

  it('is settled by a check, by a clearer category, and by the setting', async () => {
    const { api } = client();
    const txn = await buy({ categoryId: null });
    const other = await buy({ name: 'Harbor Books', categoryId: null }, checking);
    expect((await claude()).waiting).toBe(2);
    await api('POST', `/v1/transactions/${txn.id}/review`, { reviewed: true });
    expect((await claude()).transactions.map((t) => t.id)).toEqual([other.id]);

    const put = (askAbout: Settings['askAbout']) => updateSettings(db, { askAbout });
    await put('nothing');
    expect((await claude()).waiting).toBe(0);
    expect((await assistant()).found).toMatch(/asked about nothing/);
    await buy({ name: 'Bus', amount: -2_75 });
    await put('everything');
    expect((await claude()).transactions.map((t) => t.whyAsked)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    // Nothing was written for either, so the first choice brings the question back.
    await put('unclear');
    expect((await claude()).transactions.map((t) => t.id)).toEqual([other.id]);
  });

  it('takes the three choices in the settings and no other', async () => {
    const { api } = client();
    expect((await api('PATCH', '/v1/settings', { askAbout: 'everything' })).status).toBe(200);
    expect((await api('PATCH', '/v1/settings', { askAbout: 'some' })).status).toBe(400);
    expect((await getSettings(db)).askAbout).toBe('everything');
  });

  it('reads an old entry only while nobody has looked at it, and never as odd', async () => {
    const old = await buy({ date: '2024-02-01', createdAt: '2024-02-01T00:00:00.000Z' });
    await buy({ date: '2024-02-02', createdAt: '2024-02-02T00:00:00.000Z' });
    expect((await claude()).waiting).toBe(0);
    const bare = await buy({
      name: 'Old one',
      date: '2024-02-01',
      createdAt: '2024-02-01T00:00:00.000Z',
      categoryId: null,
    });
    expect((await claude()).transactions.map((t) => t.id)).toEqual([bare.id]);
    expect(old.reviewed).toBe(false);
  });
});
