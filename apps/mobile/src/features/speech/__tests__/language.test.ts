import { languageName, pickLanguage, plainTag } from '../language';

it('takes the language and country out of what Android calls a language', () => {
  expect(plainTag('en-IN-u-fw-mon-mu-celsius')).toBe('en-IN');
  expect(plainTag('en_US')).toBe('en-US');
  expect(plainTag('cmn-Hans-CN')).toBe('cmn-Hans-CN');
  expect(plainTag('en')).toBe('en');
});

describe('the language to listen in', () => {
  it("is the phone's own when it is there", () => {
    expect(pickLanguage('en-IN', ['de-DE', 'en-US', 'en-IN'])).toBe('en-IN');
    expect(pickLanguage('en-in', ['en-IN'])).toBe('en-IN');
  });

  it('is the same one from another country before it is another one', () => {
    expect(pickLanguage('en-IN', ['de-DE', 'en-GB', 'en-US'])).toBe('en-US');
    expect(pickLanguage('en-IN', ['de-DE', 'en-GB'])).toBe('en-GB');
    expect(pickLanguage('hi-IN', ['en-US', 'hi-Latn'])).toBe('hi-Latn');
  });

  it('is English when the phone speaks something the recognizer does not', () => {
    expect(pickLanguage('te-IN', ['de-DE', 'en-IN'])).toBe('en-IN');
    expect(pickLanguage('te-IN', ['de-DE'])).toBeNull();
    expect(pickLanguage('en-US', [])).toBeNull();
  });
});

it('names a language', () => {
  expect(languageName('en-IN')).toBe('English (India)');
  expect(languageName('en-NZ')).toBe('English');
  expect(languageName('en')).toBe('English');
  expect(languageName('hi-IN')).toBe('hi-IN');
});
