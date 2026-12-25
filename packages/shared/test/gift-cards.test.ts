import { describe, expect, it } from 'vitest';
import { giftCardsWorth, type Pass } from '../src';

/** Invented cards only. */
const card = (patch: Partial<Pass> = {}): Pass => ({
  id: 'pass_a',
  kind: 'gift_card',
  name: 'Invented bookshop card',
  merchant: null,
  currency: 'USD',
  startingBalance: 5_000,
  entries: [
    { id: 'e1', date: '2026-10-10', amount: -1_250, note: null },
    { id: 'e2', date: '2026-11-02', amount: 1_000, note: null },
  ],
  code: null,
  codeFormat: 'none',
  expiresOn: null,
  notes: null,
  archived: false,
  createdAt: '2026-10-01T09:00:00.000Z',
  updatedAt: '2026-11-02T09:00:00.000Z',
  ...patch,
});
const worth = (passes: Pass[], date: string) => Object.fromEntries(giftCardsWorth(passes, date));

describe('what gift cards are worth on a day', () => {
  it('follows every spend and top-up up to that day', () => {
    expect(worth([card()], '2026-09-01')).toEqual({});
    expect(worth([card()], '2026-10-05')).toEqual({ USD: 5_000 });
    expect(worth([card()], '2026-10-10')).toEqual({ USD: 3_750 });
    expect(worth([card()], '2026-11-05')).toEqual({ USD: 4_750 });
  });

  it('counts from the first entry when that is before the card was added here', () => {
    const late = card({ createdAt: '2026-11-04T09:00:00.000Z' });
    expect(worth([late], '2026-10-09')).toEqual({});
    expect(worth([late], '2026-10-10')).toEqual({ USD: 3_750 });
  });

  it('counts a card on the evening it was added, when UTC is already a day ahead', () => {
    const now = card({ entries: [], createdAt: '2026-11-06T03:30:00.000Z' });
    expect(worth([now], '2026-11-05')).toEqual({ USD: 5_000 });
    expect(worth([now], '2026-11-04')).toEqual({});
  });

  it('keeps currencies apart and leaves out what has nothing to count', () => {
    const cards = [
      card(),
      card({ id: 'b', currency: 'INR', startingBalance: 200_000, entries: [] }),
      card({ id: 'c', startingBalance: 1_500, entries: [] }),
      card({ id: 'd', archived: true }),
      card({ id: 'e', expiresOn: '2026-11-04' }),
      card({ id: 'f', expiresOn: '2026-11-05', startingBalance: 100, entries: [] }),
      card({ id: 'g', kind: 'membership', currency: null, startingBalance: null, entries: [] }),
      card({ id: 'h', startingBalance: 1_250, entries: card().entries.slice(0, 1) }),
    ];
    expect(worth(cards, '2026-11-05')).toEqual({ USD: 4_750 + 1_500 + 100, INR: 200_000 });
  });
});
