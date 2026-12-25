import {
  arrange,
  GOAL_CARDS,
  homeOrder,
  orderCards,
  otherCards,
  SAFE_TO_SPEND_CARDS,
  splitColumns,
  WIDGET_CARDS,
} from '../cardOrder';

describe('orderCards', () => {
  it('keeps the usual order with no answers', () => {
    expect(orderCards(WIDGET_CARDS, undefined)).toEqual(WIDGET_CARDS);
    expect(orderCards(WIDGET_CARDS, [])).toEqual(WIDGET_CARDS);
    expect(orderCards(SAFE_TO_SPEND_CARDS, [])).toEqual(SAFE_TO_SPEND_CARDS);
  });

  it('puts the cards of the answers first, in the order picked, then the rest as usual', () => {
    expect(orderCards(WIDGET_CARDS, ['bills', 'net_worth'])).toEqual([
      'upcoming',
      'insights',
      'alerts',
      'netWorth',
      'cashFlow',
      'review',
      'shared',
      'budget',
      'recent',
    ]);
  });

  it('names each card once when answers share cards', () => {
    const order = orderCards(WIDGET_CARDS, ['net_worth', 'save_goals', 'pay_debt']);
    expect(order.slice(0, 3)).toEqual(['netWorth', 'cashFlow', 'upcoming']);
    expect(new Set(order).size).toBe(WIDGET_CARDS.length);
    expect([...order].sort()).toEqual([...WIDGET_CARDS].sort());
  });

  it('skips cards a layout does not have', () => {
    expect(orderCards(SAFE_TO_SPEND_CARDS, ['budget'])).toEqual([
      'billsAndReview',
      'spending',
      'alerts',
      'insights',
      'shared',
      'cashFlow',
    ]);
    expect(orderCards(WIDGET_CARDS, ['budget'])[0]).toBe('budget');
  });

  it('gives every answer at least one card in each layout', () => {
    for (const goal of Object.keys(GOAL_CARDS) as (keyof typeof GOAL_CARDS)[]) {
      expect(GOAL_CARDS[goal].some((c) => WIDGET_CARDS.includes(c))).toBe(true);
      expect(GOAL_CARDS[goal].some((c) => SAFE_TO_SPEND_CARDS.includes(c))).toBe(true);
    }
  });
});

describe('homeOrder', () => {
  const widgets = { dashboardLayout: 'widgets' } as const;

  it('is the usual order until you arrange the cards', () => {
    expect(homeOrder(widgets)).toEqual(WIDGET_CARDS);
    expect(homeOrder({ dashboardLayout: 'safe_to_spend' })).toEqual(SAFE_TO_SPEND_CARDS);
    expect(homeOrder({ ...widgets, dashboardGoals: ['net_worth'] })[0]).toBe('netWorth');
  });

  it('is your order once you did, in both layouts and whatever the survey says', () => {
    const homeCards = arrange(['netWorth', 'review', 'spending']);
    expect(homeOrder({ ...widgets, homeCards, dashboardGoals: ['bills'] })).toEqual([
      'netWorth',
      'review',
      'spending',
    ]);
    expect(homeOrder({ dashboardLayout: 'safe_to_spend', homeCards })).toEqual([
      'netWorth',
      'review',
      'spending',
    ]);
    expect(otherCards(['netWorth', 'review', 'spending'])).not.toContain('review');
  });

  it('can leave only the number', () => {
    expect(homeOrder({ ...widgets, homeCards: arrange([]) })).toEqual([]);
  });

  it('shows a card that came with a later version, and skips one that is gone', () => {
    const homeCards = {
      order: ['recent', 'weather', 'alerts'],
      hidden: ['review', 'upcoming', 'shared', 'budget', 'netWorth', 'cashFlow'],
    };
    expect(homeOrder({ ...widgets, homeCards })).toEqual(['recent', 'alerts', 'insights']);
  });

  it('moves the insights up to the alerts when one of them can not wait', () => {
    expect(homeOrder(widgets, true).slice(0, 3)).toEqual(['alerts', 'insights', 'review']);
    expect(homeOrder({ dashboardLayout: 'safe_to_spend' }, true)[0]).toBe('insights');
    const homeCards = arrange(['recent', 'insights']);
    expect(homeOrder({ ...widgets, homeCards }, true)).toEqual(['recent', 'insights']);
    expect(
      homeOrder({ ...widgets, homeCards: { order: [], hidden: ['insights'] } }, true),
    ).not.toContain('insights');
  });
});

describe('splitColumns', () => {
  it('puts transaction lists under the chart and the rest beside it', () => {
    expect(splitColumns(WIDGET_CARDS)).toEqual([
      ['alerts', 'review', 'insights', 'recent'],
      ['upcoming', 'shared', 'budget', 'netWorth', 'cashFlow'],
    ]);
  });

  it('keeps the order of the answers inside each column', () => {
    const [, side] = splitColumns(orderCards(WIDGET_CARDS, ['net_worth']));
    expect(side).toEqual(['netWorth', 'cashFlow', 'upcoming', 'shared', 'budget']);
  });
});
