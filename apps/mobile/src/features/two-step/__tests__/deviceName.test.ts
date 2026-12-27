import { browserName, phoneName } from '../deviceName';

it('calls a phone what its owner calls it', () => {
  expect(phoneName('google', 'Pixel 9')).toBe('Pixel 9');
  expect(phoneName('samsung', 'SM-S000')).toBe('Samsung SM-S000');
  expect(phoneName('Nokia', 'Nokia G42')).toBe('Nokia G42');
  expect(phoneName('', '')).toBe('Android phone');
});

it('calls a browser by its name and its system', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';
  expect(browserName(`${chrome} Chrome/140.0.0.0 Safari/537.36`)).toBe('Chrome on Windows');
  expect(browserName(`${chrome} Chrome/140.0.0.0 Safari/537.36 Edg/140.0`)).toBe('Edge on Windows');
  expect(
    browserName('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'),
  ).toBe('Firefox on Linux');
  expect(
    browserName(
      'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36',
    ),
  ).toBe('Chrome on Android');
  expect(
    browserName(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
    ),
  ).toBe('Safari on Mac');
  expect(browserName('')).toBe('Browser');
});
