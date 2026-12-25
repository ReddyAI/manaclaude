import { describe, expect, it } from 'vitest';
import { outlineOf } from '../src/outline';
import { FakeAmazon } from './fakes/amazon';

const page = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('the layout of a page for the report', () => {
  const shop = new FakeAmazon([
    {
      number: '112-7654321-1234567',
      day: '2026-11-03',
      boxes: [[{ title: 'Ångström ruler for Ida Berg', price: 4599 }]],
      total: 4967,
      charges: [],
    },
  ]);
  const html = shop.answer({
    method: 'GET',
    url: 'https://www.amazon.com/gp/your-account/order-details?orderID=112-7654321-1234567',
  }).text;

  it('shows how it is built and nothing of what it says', () => {
    const text = outlineOf(page(html));
    expect(text).toContain('div#orderDetails');
    expect(text).toContain('[data-component=purchasedItems]');
    expect(text).toContain('"$99.99"');
    expect(text).toContain('"Aaaaaaaa aaaaa aaa Aaa Aaaa"');
    for (const secret of ['112', '7654321', 'Ida', 'Berg', 'ruler', 'November', '45', 'Fjord'])
      expect(text).not.toContain(secret);
  });

  it('shows the first few of a long list', () => {
    const text = outlineOf(page(`<main>${'<p class="row">Something 12</p>'.repeat(50)}</main>`));
    expect(text.split('\n')).toEqual([
      'main',
      ' p.row "Aaaaaaaaa 99"',
      ' p.row "Aaaaaaaaa 99"',
      ' p.row "Aaaaaaaaa 99"',
    ]);
  });

  it('leaves scripts out and stops at its size', () => {
    const text = outlineOf(
      page(`<main><script>var name = 'Ida'</script>${'<i></i><b></b>'.repeat(900)}</main>`),
      500,
    );
    expect(text).not.toContain('Ida');
    expect(text.length).toBeLessThanOrEqual(500);
  });

  it('does the same for data', () => {
    const text = outlineOf({
      orders: [{ order_number: '912000001', total: 45.99, paid: true, note: null }],
      'guest 42': 'Ida Berg',
    });
    expect(text.split('\n')).toEqual([
      '{',
      ' orders: list of 1',
      '  -: {',
      '   order_number: "999999999"',
      '   total: number',
      '   paid: boolean',
      '   note: null',
      ' guest 99: "Aaa Aaaa"',
    ]);
  });
});
