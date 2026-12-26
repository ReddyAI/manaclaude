/** "en-IN" of "en-IN-u-mu-celsius", which is what Android calls a language with settings of its own. */
export const plainTag = (tag: string): string =>
  tag.replace(/_/g, '-').replace(/-[a-z0-9](?:-.*)?$/i, '');

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const base = (tag: string) => tag.split('-')[0]!.toLowerCase();

/**
 * The language to listen in, out of what there is: the phone's own, else the
 * same one from another country, else English, which is what Passbook speaks.
 */
export function pickLanguage(wanted: string, there: readonly string[]): string | null {
  const tags = there.map(plainTag);
  const from = (language: string) =>
    tags.find((t) => same(t, `${language}-US`)) ?? tags.find((t) => base(t) === language);
  return tags.find((t) => same(t, wanted)) ?? from(base(wanted)) ?? from('en') ?? null;
}

const COUNTRIES: Record<string, string> = {
  AU: 'Australia',
  CA: 'Canada',
  GB: 'UK',
  IN: 'India',
  SG: 'Singapore',
  US: 'US',
};

/** "English (India)". A language without a name here goes by its tag. */
export function languageName(tag: string): string {
  const [language, country] = [base(tag), tag.split('-').at(-1)!.toUpperCase()];
  if (language !== 'en') return tag;
  return COUNTRIES[country] ? `English (${COUNTRIES[country]})` : 'English';
}
