import {
  addPayer,
  dropPayer,
  forgetPerson,
  leaveAlone,
  letWait,
  NO_SHARING,
  noLongerAlone,
  putSharingRule,
  rememberPayer,
  SETTINGS_LIMITS,
  shopRule,
  splitText,
  type Sharing,
} from '@manaclaude/shared';
import { getFinance } from '../../../data/store';
import { sharePurchase } from '../actions';
import { draftOf, ME, resolveShare, startDraft, switchShareBy, type ShareDraft } from '../draft';
import { askText, entryTitle, openEntries, overview } from '../overview';
import { equally, incoming, lookups, PRIYA, purchase, SAM, withPeople } from './helpers';

const nameOf = (id: string) => (id === SAM.id ? 'Sam' : 'Priya');
const draft = (over: Partial<ShareDraft> = {}): ShareDraft => ({
  me: true,
  people: [SAM.id],
  by: 'equal',
  texts: {},
  ...over,
});

describe('what you chose about shared costs', () => {
  it('keeps one standing choice per shop, whatever the branch, and per card', () => {
    const rule = { id: 'a', on: 'shop' as const, match: 'Corner Market 12', since: '2026-10-01' };
    const one = putSharingRule(NO_SHARING, { ...rule, split: equally(SAM) });
    const two = putSharingRule(one, {
      ...rule,
      id: 'b',
      match: 'Corner Market 7',
      split: equally(SAM, PRIYA),
      since: '2026-09-01',
    });
    expect(two.rules).toHaveLength(1);
    expect(two.rules[0]).toMatchObject({
      id: 'a',
      since: '2026-09-01',
      split: equally(SAM, PRIYA),
    });
    const card = putSharingRule(two, {
      ...rule,
      id: 'c',
      on: 'account',
      match: 'acc_1',
      split: equally(SAM),
    });
    expect(card.rules.map((r) => r.id)).toEqual(['a', 'c']);
    // A card's choice is no choice for the shop itself.
    expect(shopRule(card, 'Corner Market', '2026-10-05')?.id).toBe('a');
    expect(shopRule(card, 'Cinema', '2026-10-05')).toBeNull();
    expect(shopRule(card, 'Corner Market', '2026-08-31')).toBeNull();
  });

  it('remembers what stays yours, the newest five hundred of them', () => {
    let s: Sharing = letWait(NO_SHARING, 't1', equally(SAM));
    s = leaveAlone(s, 't1');
    expect(s.waiting).toEqual([]);
    expect(s.leftAlone).toEqual(['t1']);
    for (let i = 0; i < SETTINGS_LIMITS.sharingLeftAlone; i += 1) s = leaveAlone(s, `x${i}`);
    expect(s.leftAlone).toHaveLength(SETTINGS_LIMITS.sharingLeftAlone);
    expect(s.leftAlone).not.toContain('t1');
    expect(noLongerAlone(s, 'x3').leftAlone).not.toContain('x3');
    expect(noLongerAlone(s, 'nothing')).toBe(s);
  });

  it('learns the name on a payment once', () => {
    withPeople();
    const txn = incoming('in1', 'Zelle payment from SAMUEL J RIVERA 88412', 4_000);
    const s = rememberPayer(NO_SHARING, SAM, txn);
    expect(s.paysAs[SAM.id]).toEqual(['samuel rivera']);
    expect(addPayer(s, SAM.id, '  SAMUEL   rivera ')).toBe(s);
    expect(dropPayer(s, SAM.id, 'samuel rivera').paysAs).toEqual({});
  });

  it('forgets everything about someone who is removed', () => {
    let s = putSharingRule(NO_SHARING, {
      id: 'a',
      on: 'shop',
      match: 'Cinema',
      split: equally(SAM, PRIYA),
      since: '2026-10-01',
    });
    s = letWait(addPayer(s, SAM.id, 'sam r'), 't1', equally(SAM));
    expect(forgetPerson(s, SAM.id)).toEqual(NO_SHARING);
    expect(forgetPerson(s, 'tag_person_other')).toEqual(s);
  });

  it('says a split in words', () => {
    expect(splitText(equally(SAM), nameOf)).toBe('Equally with Sam');
    expect(splitText(equally(SAM, PRIYA), nameOf)).toBe('Equally with Sam and Priya');
    expect(splitText({ mine: 0, others: [{ person: SAM.id, weight: 1 }] }, nameOf)).toBe(
      'All for Sam',
    );
    expect(splitText({ mine: 3, others: [{ person: SAM.id, weight: 2 }] }, nameOf)).toBe(
      'You 60%, Sam 40%',
    );
  });
});

describe('what is typed in the share sheet', () => {
  it('needs someone, then divides equally', () => {
    expect(resolveShare(-1_754, 'USD', draft({ people: [] }), nameOf).split).toBeNull();
    const r = resolveShare(-1_754, 'USD', draft({ people: [SAM.id, PRIYA.id] }), nameOf);
    expect(r.split).toEqual(equally(SAM, PRIYA));
    expect([...r.sizes.values()]).toEqual([585, 585, 584]);
  });

  it('takes percentages and gives an empty part the rest', () => {
    const r = resolveShare(
      -10_000,
      'USD',
      draft({ by: 'percent', texts: { [SAM.id]: '40' } }),
      nameOf,
    );
    expect(r.split).toEqual({ mine: 3, others: [{ person: SAM.id, weight: 2 }] });
    expect(r.sizes.get(ME)).toBe(6_000);
  });

  it('names the part that is wrong', () => {
    const wrong = draft({ by: 'percent', texts: { [SAM.id]: 'abc' } });
    expect(resolveShare(-10_000, 'USD', wrong, nameOf).problem).toMatch(/^Sam's part needs/);
    const mine = draft({ by: 'amount', texts: { [ME]: '-1' } });
    expect(resolveShare(-10_000, 'USD', mine, nameOf).problem).toMatch(/^Your part needs/);
  });

  it('keeps what was typed when it is said the other way', () => {
    const typed = draft({ by: 'percent', texts: { [SAM.id]: '25' } });
    const amounts = switchShareBy(-20_000, 'USD', typed, 'amount');
    expect(amounts.texts[SAM.id]).toBe('50.00');
    expect(switchShareBy(-20_000, 'USD', amounts, 'equal').texts).toEqual({});
  });

  it('shows a kept choice as it would be typed', () => {
    expect(draftOf({ mine: 7, others: [{ person: SAM.id, weight: 3 }] })).toEqual(
      draft({ by: 'percent', texts: { [SAM.id]: '30' } }),
    );
    expect(draftOf(equally(SAM))).toEqual(draft());
  });

  it('opens the way the last one there was divided', () => {
    withPeople();
    const txn = purchase((t) => t.categoryId === 'cat_groceries');
    expect(startDraft(txn, lookups(), NO_SHARING)).toEqual(draft({ people: [] }));
    sharePurchase(txn.id, { mine: 7, others: [{ person: PRIYA.id, weight: 3 }] });
    const again = draft({ people: [PRIYA.id], by: 'percent', texts: { [PRIYA.id]: '30' } });
    // The same one, and the next one anywhere.
    expect(startDraft(txn, lookups(), NO_SHARING)).toEqual(again);
    expect(startDraft(purchase(), lookups(), NO_SHARING)).toEqual(again);
    // A standing choice for the shop goes first.
    const next = purchase();
    const rules = [
      { id: 'a', on: 'shop' as const, match: next.name, split: equally(SAM), since: '2026-01-01' },
    ];
    expect(startDraft(next, lookups(), { ...NO_SHARING, rules })).toEqual(draft());
  });
});

describe('who owes what', () => {
  it('adds up what is open and sorts people by it', () => {
    withPeople();
    const [a, b] = [purchase(), purchase((t) => t.categoryId === 'cat_groceries')];
    sharePurchase(a.id, equally(SAM));
    sharePurchase(b.id, equally(SAM, PRIYA));
    const today = getFinance().transactions[0]!.date;
    const o = overview(lookups().shared, today, (amount) => amount);
    expect(o.open.map((l) => l.person.name)).toEqual(['Sam Rivera', 'Priya']);
    expect(o.owed).toBe(o.open.reduce((sum, l) => sum + l.total, 0));
    expect(o.owe).toBe(0);
    expect(o.even).toEqual([]);
    // Someone new is even, and stays in sight.
    withPeople();
    expect(overview(lookups().shared, today, (n) => n).even).toHaveLength(2);
  });

  it('asks for the open amount and names only what it is made of', () => {
    withPeople();
    const [a, b] = [purchase(), purchase((t) => t.categoryId === 'cat_groceries')];
    sharePurchase(b.id, equally(SAM));
    const account = () => lookups().shared.accounts.get(SAM.id)!;
    const text = askText(SAM, account());
    expect(text).toMatch(/^Hi Sam Rivera, your part of our shared costs comes to \$[\d,.]+:\n/);
    expect(text).toContain(b.name);
    sharePurchase(a.id, equally(SAM));
    expect(openEntries(account(), 'USD')).toHaveLength(2);
    expect(entryTitle(account().entries[0]!, SAM.name)).toBe(a.name);
  });
});
