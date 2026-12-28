import { SETTINGS_PAGES, settingsPath, type SettingsPage } from '../../../navigation/settingsPages';
import { PLACES, type Place } from '../../assistant/places';
import { SETTING_IDS, settingOf, type SettingId } from './settingsIndex';

/** Something the search in Settings can find: one setting, a page of them, or what Settings links to. */
export interface Findable {
  key: string;
  name: string;
  /** Under the name: where it is, and what it does. */
  line: string;
  /** Where a tap leads: a page of Settings, or another screen. */
  page?: SettingsPage;
  path: string;
  /** The setting to scroll to on that page. */
  setting?: SettingId;
  /** Other names it goes by. */
  also: string;
  /** Everything else that is written about it. */
  words: string;
}

/** What Settings only links to, by the names in places.ts. */
const LINKED = [
  'categories',
  'rules',
  'shared',
  'history',
  'bank-reviews',
  'activity',
  'status',
  'assistants',
  'planning',
];

const ofPlace = (p: Place): Findable => ({
  key: p.id,
  name: p.names[0]!,
  line: p.about.charAt(0).toUpperCase() + p.about.slice(1),
  path: p.path,
  also: p.names.slice(1).join(' '),
  words: p.about,
});

const PAGES: Findable[] = (Object.keys(SETTINGS_PAGES) as SettingsPage[]).map((page) => ({
  ...ofPlace(PLACES.find((p) => p.id === `settings-${page}`)!),
  name: SETTINGS_PAGES[page],
  page,
}));

const SINGLE: Findable[] = SETTING_IDS.map((id) => {
  const { page, name, help, also = [] } = settingOf(id);
  const title = SETTINGS_PAGES[page];
  return {
    key: id,
    name,
    line: help ? `${title}. ${help}` : title,
    page,
    path: settingsPath(page),
    setting: id,
    also: also.join(' '),
    words: [title, help].join(' '),
  };
});

export const FINDABLE: readonly Findable[] = [
  ...PAGES,
  ...SINGLE,
  ...LINKED.map((id) => ofPlace(PLACES.find((p) => p.id === id)!)),
  {
    key: 'tags',
    name: 'Tags',
    line: 'Below the categories: make, rename, merge or delete them',
    path: '/categories',
    also: 'labels hashtags',
    words: 'categories',
  },
];

/** Words people use for the same thing. One of them finds what is called by another. */
const WORDS: readonly (readonly string[])[] = [
  ['bot', 'chatbot', 'assistant', 'claude', 'chatgpt', 'gpt', 'ai'],
  ['dark', 'night', 'theme', 'look', 'appearance'],
  ['colour', 'color', 'palette', 'theme'],
  ['password', 'pin', 'passcode', 'fingerprint', 'lock'],
  ['backup', 'export', 'download', 'restore', 'save'],
  ['rate', 'currency', 'dollar', 'rupee', 'usd', 'inr', 'exchange'],
  ['vibration', 'vibrate', 'haptic', 'buzz'],
  ['notification', 'alert'],
  ['home', 'dashboard'],
  ['budget', 'spending plan'],
  ['retirement', 'pension', 'planning', 'goal'],
  ['split', 'shared', 'share', 'roommate'],
  ['update', 'version', 'status'],
  ['import', 'monefy', 'history'],
];

/** Small words that say nothing about which setting is meant. */
const FILLER = new Set(
  'the my a an to of for in on and or is it how do i change set setting settings'.split(' '),
);

const split = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Without the s of a plural, so that "budgets" and "budget" are one word. */
const stem = (word: string): string =>
  word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;

/** How many letters may be wrong. */
const slips = (word: string): number => (word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0);

/** Letters to change, add, drop or swap with the next one to get from one word to the other. */
export function distance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min(
        rows[i - 1]![j]! + 1,
        row[j - 1]! + 1,
        rows[i - 1]![j - 1]! + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      row.push(best);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

/** How well something fits: the smaller, the better. */
const BEGINS = 0;
const HOLDS = 1;
const ANOTHER_NAME = 2;
const ANOTHER_WORD = 3;
const SLIP = 4;

interface Prepared {
  item: Findable;
  name: string[];
  also: string[];
  words: string[];
  /** Other words for those in the name and beside it. */
  same: Set<string>;
}

const PREPARED: readonly Prepared[] = FINDABLE.map((item) => {
  const name = split(item.name).map(stem);
  const also = split(item.also).map(stem);
  const words = split(item.words).map(stem);
  const own = new Set([...name, ...also, ...words]);
  const same = new Set(
    WORDS.filter((group) => group.some((w) => split(w).every((part) => own.has(stem(part)))))
      .flat()
      .flatMap(split)
      .map(stem),
  );
  return { item, name, also, words, same };
});

/** How one typed word fits, or null. The last word may still be half typed, so its beginning counts. */
function fit(word: string, { name, also, words, same }: Prepared): number | null {
  const starts = (w: string) => w.startsWith(word);
  if (name.some((w) => starts(w) || (word.length > 2 && w.includes(word)))) return HOLDS;
  if (also.some(starts)) return ANOTHER_NAME;
  if (words.some(starts) || [...same].some(starts)) return ANOTHER_WORD;
  const allowed = slips(word);
  const near = (w: string) =>
    allowed > 0 && Math.abs(w.length - word.length) <= allowed && distance(w, word) <= allowed;
  return [...name, ...also, ...words, ...same].some(near) ? SLIP : null;
}

/** What fits every typed word, the best first. Nothing typed finds nothing. */
export function searchSettings(typed: string): Findable[] {
  const all = split(typed);
  const telling = all.filter((w) => !FILLER.has(w));
  const wanted = (telling.length > 0 ? telling : all).map(stem);
  if (wanted.length === 0) return [];
  const start = all.join(' ');
  const found: { item: Findable; worst: number; sum: number }[] = [];
  for (const p of PREPARED) {
    const fits = wanted.map((w) => fit(w, p));
    if (fits.includes(null)) continue;
    const begins = split(p.item.name).join(' ').startsWith(start);
    const each = fits as number[];
    found.push({
      item: p.item,
      worst: begins ? BEGINS : Math.max(...each),
      sum: each.reduce((a, b) => a + b, 0),
    });
  }
  // Sorting keeps the order of the list where two fit equally well.
  return found.sort((a, b) => a.worst - b.worst || a.sum - b.sum).map((f) => f.item);
}
