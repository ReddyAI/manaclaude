/**
 * A made-up Amazon: the pages the reader asks for, built the way Amazon builds
 * them, around invented orders. Unit tests ask it directly; the browser test
 * puts it behind a real address.
 */

export interface FakeItem {
  title: string;
  /** For one, in cents. null: the page has no price for it. */
  price: number | null;
  quantity?: number;
}

export interface FakeCharge {
  /** "2026-11-05" */
  day: string;
  /** In cents, positive. A refund is negative. */
  amount: number;
  method?: string;
  label?: string;
  /** More orders the same charge paid for. */
  also?: string[];
}

export interface FakeOrder {
  number: string;
  day: string;
  boxes: FakeItem[][];
  total: number;
  /** When it isn't the sum of the prices. */
  subtotal?: number;
  charges: FakeCharge[];
  /** Films and the like: a plain page with a link to the product. */
  digital?: boolean;
  cancelled?: boolean;
  /** The page opens, but none of its parts are where they were. */
  unreadable?: boolean;
}

export interface FakeRequest {
  method: string;
  url: string;
  body?: string;
  headers?: Record<string, string>;
}

export interface FakeAnswer {
  status: number;
  text: string;
  /** Where the browser ends up, for the sign-in. */
  url?: string;
}

const MONTHS =
  'January February March April May June July August September October November December'.split(
    ' ',
  );

/** "2026-11-05" as "November 5, 2026". */
export function longDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${MONTHS[m! - 1]} ${d}, ${y}`;
}

const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

const page = (body: string) =>
  `<!doctype html><html><head><title>Amazon</title></head><body><div id="a-page"><header id="navbar"><a href="/dp/B000000000">Deals for you today</a></header>${body}</div></body></html>`;

export const SIGN_IN = page(
  '<form name="signIn" action="/ap/signin"><input name="email" /></form>',
);
export const ROBOT_CHECK = page(
  '<form action="/errors/validateCaptcha"><input id="captchacharacters" name="field-keywords" /></form>',
);

type Line = FakeCharge & { numbers: string[] };

export class FakeAmazon {
  state: 'ok' | 'signed-out' | 'robot' = 'ok';
  /** How the list of charges comes: with a form, as data, or in a way nobody knows. */
  chargesAs: 'form' | 'data' | 'unknown' = 'form';
  /** The order list's cards come scrambled unless the plain version is asked for. */
  scrambled = false;
  perPage = 20;
  readonly asked: string[] = [];

  constructor(public orders: FakeOrder[]) {}

  answer(request: FakeRequest): FakeAnswer {
    const url = new URL(request.url);
    this.asked.push(`${request.method} ${url.pathname}${url.search}`);
    if (this.state === 'signed-out')
      return { status: 200, text: SIGN_IN, url: 'https://www.amazon.com/ap/signin?return_to=x' };
    if (this.state === 'robot') return { status: 200, text: ROBOT_CHECK };
    switch (url.pathname) {
      case '/cpe/yourpayments/transactions':
        return { status: 200, text: this.charges(request) };
      case '/payments-portal/data/iris/live/v1/data/manage/get-transactions':
        return this.moreData(request);
      case '/gp/your-account/order-details':
      case '/gp/digital/your-account/order-summary.html':
        return this.order(url.searchParams.get('orderID'));
      case '/your-orders/orders':
        return { status: 200, text: this.list(url.searchParams) };
      default:
        return { status: 404, text: page('<h1>Page not found</h1>') };
    }
  }

  private lines(): Line[] {
    return this.orders
      .flatMap((o) =>
        o.charges.map((c) => ({ ...c, numbers: [o.number, ...(c.also ?? [])].filter(Boolean) })),
      )
      .sort((a, b) => b.day.localeCompare(a.day));
  }

  private pageOf(n: number): { lines: Line[]; more: boolean } {
    const lines = this.lines();
    return {
      lines: lines.slice(n * this.perPage, (n + 1) * this.perPage),
      more: lines.length > (n + 1) * this.perPage,
    };
  }

  private charges(request: FakeRequest): string {
    if (this.chargesAs === 'unknown') return page('<main><p>Your payments moved.</p></main>');
    if (this.chargesAs === 'data') {
      const { lines, more } = this.pageOf(0);
      const data = {
        props: {
          pageProps: {
            token: 'page-token',
            request: { locale: 'en_US', widgetName: 'ViewTransactions' },
            state: {
              transactionResponseState: {
                hasMore: more,
                lastEvaluatedPageKey: more ? { page: 1 } : null,
                visibleTransactionResponse: { transactionList: lines.map(dataLine) },
              },
            },
          },
        },
      };
      return page(
        `<div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`,
      );
    }
    const state = new URLSearchParams(request.body ?? '').get('ppw-widgetState');
    const n = Number(state?.replace('state-', '') ?? 0);
    const { lines, more } = this.pageOf(n);
    const days = [...new Set(lines.map((l) => l.day))];
    return page(
      `<div class="pmts-portal-component"><form method="post" action="/cpe/yourpayments/transactions">
        <input type="hidden" name="ppw-widgetState" value="state-${n + 1}" /><input type="hidden" name="ie" value="UTF-8" />
        ${days
          .map(
            (day) =>
              `<div class="a-section a-spacing-base apx-transaction-date-container"><span>${longDay(day)}</span></div>
               <div class="a-box a-spacing-base"><div class="a-box-inner">${lines
                 .filter((l) => l.day === day)
                 .map(formLine)
                 .join('<hr />')}</div></div>`,
          )
          .join('')}
        <span class="a-button"><input type="submit" name='ppw-widgetEvent:DefaultNextPageNavigationEvent:{"nextPageKey":"${n + 1}"}' ${more ? '' : 'disabled'} /></span>
      </form></div>`,
    );
  }

  private moreData(request: FakeRequest): FakeAnswer {
    if (request.headers?.['x-amzn-upx-token'] !== 'page-token') return { status: 403, text: '{}' };
    const { page: n } = (
      JSON.parse(request.body ?? '{}') as { exclusiveStartKey: { page: number } }
    ).exclusiveStartKey;
    const { lines, more } = this.pageOf(n);
    return {
      status: 200,
      text: JSON.stringify({
        displayResponse: {
          transactionsList: lines.map(dataLine),
          lastEvaluatedKey: more ? { page: n + 1 } : null,
        },
      }),
    };
  }

  private order(number: string | null): FakeAnswer {
    const o = this.orders.find((x) => x.number === number);
    if (!o) return { status: 404, text: page('<h1>We can’t find that order</h1>') };
    if (o.unreadable)
      return { status: 200, text: page(`<main><p>Order ${o.number} for Ida Berg</p></main>`) };
    if (o.digital)
      return {
        status: 200,
        text: page(
          `<div class="content"><b>Digital Order: ${longDay(o.day)}</b><b>Total for this Order: ${money(o.total)}</b>${o.boxes
            .flat()
            .map((i, n) => `<a href="/dp/B00000000${n}?ref=x">${i.title}</a>`)
            .join('')}</div><div id="rhf"><a href="/dp/B111111111">More like this</a></div>`,
        ),
      };
    const goods =
      o.subtotal ?? o.boxes.flat().reduce((sum, i) => sum + (i.price ?? 0) * (i.quantity ?? 1), 0);
    const rows: [string, number][] = [
      ['Item(s) Subtotal:', goods],
      ['Shipping &amp; Handling:', 0],
      ['Estimated tax to be collected:', Math.max(0, o.total - goods)],
      ['Grand Total:', o.total],
    ];
    return {
      status: 200,
      text: page(`<div id="orderDetails">
        <div data-component="briefOrderInfo"><div class="a-row"><div class="a-column">Order placed <span data-component="orderDate">${longDay(o.day)}</span></div><div class="a-column">Order # ${o.number}</div></div></div>
        ${o.cancelled ? '<h4 class="a-alert-heading">This order has been cancelled.</h4>' : ''}
        <div data-component="orderCard"><div data-component="shipments">${o.boxes
          .map(
            (items) =>
              `<div class="a-box"><div class="a-box-inner"><h4 class="od-status-message">Delivered</h4><div data-component="purchasedItems">${items
                .map(orderItem)
                .join('')}</div></div></div>`,
          )
          .join('')}</div></div>
        <div data-component="orderSubtotals">${rows
          .map(
            ([label, value]) =>
              `<div class="a-row"><div class="a-column a-span7">${label}</div><div class="a-column a-span5 a-span-last">${money(value)}</div></div>`,
          )
          .join('')}</div>
        <div class="a-carousel"><a href="/dp/B222222222">Buy it again</a></div>
      </div>`),
    };
  }

  private list(asked: URLSearchParams): string {
    const year = asked.get('timeFilter')!.replace('year-', '');
    const start = Number(asked.get('startIndex'));
    const orders = this.orders
      .filter((o) => o.day.startsWith(year))
      .sort((a, b) => b.day.localeCompare(a.day));
    const plain = !this.scrambled || asked.get('disableCsd') === 'no-js';
    return page(
      `<div class="js-yo-container"><span class="num-orders">${orders.length} orders</span> placed in ${year}</div>${orders
        .slice(start, start + 10)
        .map((o) =>
          plain
            ? `<div class="order-card"><div class="order-header"><div class="a-column a-span3">Order placed ${longDay(o.day)}</div><div class="a-column a-span2">${money(o.total)}</div><div class="yohtmlc-order-id"><span>Order #</span> <bdi dir="ltr">${o.number}</bdi></div></div></div>`
            : '<div class="order-card"><div class="csd-encrypted-sensitive">c2NyYW1ibGVk</div></div>',
        )
        .join('')}`,
    );
  }
}

function formLine(l: Line): string {
  return `<div class="a-section apx-transactions-line-item-component-container">
    <div class="a-row"><div class="a-column a-span9"><span class="a-size-base a-text-bold">${l.method ?? 'Visa ****1234'}</span></div><div class="a-column a-span3 a-span-last"><span class="a-size-base-plus a-text-bold">${money(-l.amount)}</span></div></div>
    ${l.numbers
      .map(
        (n) =>
          `<div class="a-section"><div class="a-row"><div class="a-column a-span12"><a class="a-link-normal" href="/gp/css/summary/edit.html?orderID=${n}">Order #${n}</a></div></div></div>`,
      )
      .join('')}
    <div class="a-section"><div class="a-row"><div class="a-column a-span12"><span class="a-size-base">${l.label ?? 'AMZN Mktp US'}</span></div></div></div>
  </div>`;
}

const dataLine = (l: Line) => ({
  formattedDate: longDay(l.day),
  formattedAmount: money(-l.amount),
  orderData: l.numbers.map((n) => ({ orderDisplayString: `Order #${n}` })),
  paymentMethodDisplayStringData: { paymentMethodName: l.method ?? 'Visa ****1234' },
  statementDescriptor: l.label ?? 'AMZN Mktp US',
});

function orderItem(i: FakeItem): string {
  const price =
    i.price === null
      ? ''
      : `<div data-component="unitPrice"><span class="a-price a-text-price"><span class="a-offscreen">${money(i.price)}</span><span aria-hidden="true">${money(i.price)}</span></span></div>`;
  return `<div class="a-fixed-left-grid"><div class="a-fixed-left-grid-inner">
    <div data-component="itemImage"><img alt="${i.title}" />${(i.quantity ?? 1) > 1 ? `<div class="od-item-view-qty"><span>${i.quantity}</span></div>` : ''}</div>
    <div><div data-component="itemTitle"><a class="a-link-normal" href="/dp/B333333333?ref=ppx">${i.title}</a></div><div data-component="orderedMerchant">Sold by: Fjord Supplies</div>${price}</div>
  </div></div>`;
}
