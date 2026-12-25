import { decimal, fileSlug, toCsv } from '../csv';

describe('CSV text', () => {
  it('starts with a byte order mark and ends every line the way spreadsheets expect', () => {
    expect(toCsv(['A', 'B'], [['x', 1]])).toBe('\uFEFFA,B\r\nx,1\r\n');
  });

  it('puts quotes round text with a comma, a quote or a new line in it', () => {
    expect(toCsv(['A'], [['Trader Joe\'s, "Oak St"'], ['one\ntwo']])).toBe(
      '\uFEFFA\r\n"Trader Joe\'s, ""Oak St"""\r\n"one\ntwo"\r\n',
    );
  });

  it('leaves out what is not there', () => {
    expect(toCsv(['A', 'B', 'C'], [[null, undefined, '']])).toBe('\uFEFFA,B,C\r\n,,\r\n');
  });

  it("keeps a bank's text from running as a formula, and leaves amounts alone", () => {
    const line = (cell: string) => toCsv(['A'], [[cell]]).split('\r\n')[1];
    expect(line('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(line('+1 800 555 0100')).toBe("'+1 800 555 0100");
    expect(line('@name')).toBe("'@name");
    expect(line('-12.34')).toBe('-12.34');
    expect(line('- pending -')).toBe("'- pending -");
  });
});

describe('an amount in a spreadsheet', () => {
  it('is exact in every currency', () => {
    expect(decimal(-1234, 'USD')).toBe('-12.34');
    expect(decimal(5, 'USD')).toBe('0.05');
    expect(decimal(0, 'INR')).toBe('0.00');
    expect(decimal(1500, 'JPY')).toBe('1500');
    expect(decimal(-7, 'JPY')).toBe('-7');
  });
});

describe('a file name', () => {
  it('keeps letters and digits of the title', () => {
    expect(fileSlug('Dining out, Last month')).toBe('dining-out-last-month');
    expect(fileSlug('Café & crème')).toBe('cafe-creme');
    expect(fileSlug('₹')).toBe('transactions');
  });
});
