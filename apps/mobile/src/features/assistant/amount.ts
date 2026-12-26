import type { CurrencyCode } from '@manaclaude/shared';
import type { Said } from './said';

/**
 * Reads how much a sentence speaks of and in which currency: "$12.50", "500
 * rupees", "1.5 lakh", "twenty five dollars", "12 dollars and 50 cents".
 */

/** What money is called. The kinds of dollars come before the plain one. */
const MONEY: readonly (readonly [code: CurrencyCode, sign: string | null, words: string])[] = [
  ['CAD', 'CA?\\$', 'canadian dollars?'],
  ['AUD', 'AU?\\$', 'australian dollars?'],
  ['NZD', 'NZ\\$', 'new zealand dollars?'],
  ['SGD', 'SG?\\$', 'singapore dollars?'],
  // Dollar Tree is a shop.
  ['USD', '(?:US)?\\$', '(?:(?:us|american) )?dollars?(?! (?:tree|general|store)\\b)|bucks?'],
  ['INR', '₹', 'rs|(?:indian )?rupees?'],
  ['EUR', '€', 'euros?'],
  // "2 pounds of apples" is a weight.
  ['GBP', '£', '(?:british )?pounds?(?! of\\b)|quid'],
  ['AED', null, 'dirhams?'],
  ['CHF', null, '(?:swiss )?francs?'],
  ['CZK', 'Kč', 'korunas?'],
  ['UAH', '₴', 'hryvnias?'],
  ['JPY', '¥', 'yen'],
  ['MXN', null, '(?:mexican )?pesos?'],
];

const SIGN = MONEY.flatMap(([, sign]) => sign ?? []).join('|');
const CODE = [...MONEY.map(([code]) => code), 'rs\\.?'].join('|');
const WORD = MONEY.map(([code, , words]) => `${code}|${words}`).join('|');

const ONES = 'one two three four five six seven eight nine'.split(' ');
const TEENS =
  'ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const NUMBERS = new Map([
  ['a', 1],
  ['an', 1],
  ...ONES.map((word, i) => [word, i + 1] as const),
  ...TEENS.map((word, i) => [word, i + 10] as const),
  ...TENS.map((word, i) => [word, (i + 2) * 10] as const),
]);
const SCALES = new Map([
  ['hundred', 100],
  ['k', 1_000],
  ['thousand', 1_000],
  ['lakh', 100_000],
  ['lac', 100_000],
  ['million', 1_000_000],
  ['cr', 10_000_000],
  ['crore', 10_000_000],
]);

/** "45", "1,250.75", ".50" */
const DIGITS = '(?:(?:\\d[\\d,]*)?\\.\\d+|\\d[\\d,]*)';
const ONE = ONES.join('|');
/** Ten to ninety-nine. */
const TWO_DIGITS = `(?:(?:${TENS.join('|')})(?:[ -](?:${ONE}))?|${TEENS.join('|')})`;
const COUNT = `(?:${DIGITS}|\\b(?:${TWO_DIGITS}|${ONE})\\b)`;
/** "Two fifty", the way it is said out loud. */
const PAIR = `(${TWO_DIGITS}|${ONE}) (${TWO_DIGITS})\\b`;
const SCALE = '(?:\\s*(?:hundred|thousands?|k|la(?:kh|c)s?|million|cr(?:ores?)?)\\b)';
/** "2k", "a hundred", "1 lakh 20 thousand", "two hundred and fifty" */
const SCALED = `(?:${COUNT}|\\ban?)${SCALE}+(?:\\s+(?:and\\s+)?${COUNT}${SCALE}*)*`;
const NUMBER = `(?:${SCALED}|${COUNT})`;
const CENTS = `(?:\\s*,?\\s*(?:and\\s+)?(${COUNT})\\s*(?:cents?|paise)\\b)?`;

/** "$45", "Rs. 1,200/-", "EUR 20", "₹1.5 lakh" */
const SIGNED = `(?<![\\p{L}\\d])(${SIGN}|${CODE})\\s*(${DIGITS}${SCALE}*)${CENTS}(?:/-)?`;
/** "45 dollars", "a dollar", "20 €" */
const NAMED = `(?<![\\w.,-])(${NUMBER}|an?)(?:\\s*-?\\s*)(?:(${SIGN})(?!\\s*\\d)|(${WORD})\\b\\.?)${CENTS}`;
/** What follows an amount, as nothing else that is counted has it: "spent 20 on". */
const STOP =
  '(?=\\s*(?:$|[,.;!](?!\\d)|(?:for|on|at|to|from|in|as|with|by|back|cash|today|yesterday|this|last)\\b))';

const pattern = (source: string) => new RegExp(source, 'iu');
const bare = (source: string) => source.replace(/\((?!\?)/g, '(?:');

const MONEY_SAID = `(?:${bare(SIGNED)}|${bare(NAMED)})`;
const ABOUT = '(?:(?:of|about|around|like|only|just|almost|nearly|another)\\s+)*';

/** The sentence starts with an amount: "$20 groceries", "add 15 for lunch", "add a $12 lunch", "expense 35 haircut". */
export const AMOUNT_FIRST = pattern(
  `^(?:(?:add|log|record|enter|cash|(?:new\\s+)?(?:expense|income))\\s*[:.,]?\\s+${ABOUT}(?:an?\\s+(?=${MONEY_SAID}))?)?(?:${MONEY_SAID}|(?:${bare(PAIR)}|${NUMBER})${STOP}|${DIGITS}k?\\b)`,
);
/** "$5 for tea and $6 for coffee" is more than one entry. */
export const SEVERAL = pattern(
  `${MONEY_SAID}.*?${MONEY_SAID}|\\b(?:and|plus)\\s+${NUMBER}\\s+(?:for|on|at)\\b`,
);
/** "Had lunch for $15", "took a cab, it was 20 dollars". Not "had 50 dollars left". */
export const HAD_FOR = pattern(
  `\\b(?:had|ate|took|got|grabbed|ordered)\\s+(?!${ABOUT}(?:${MONEY_SAID}|${NUMBER}${STOP})).*?(?:\\b(?:for|was|cost(?:\\s+me)?)\\s+|[,:]\\s*)${ABOUT}${MONEY_SAID}`,
);
/** What "add" can turn into when it is said out loud, straight before an amount that is spoken of alone. */
const HEARD = pattern(
  `^(at|ad|and|edit|had|an?)\\s+(?=((?:${MONEY_SAID}|${NUMBER}${STOP})(?!\\s*(?:[ap]\\.?m\\b|o'?clock|:\\d)))(.*))`,
);
/** An amount further on: "At 12 I had lunch for $15" starts with a time. */
const ANOTHER = pattern(
  `${MONEY_SAID}|\\b(?:for|was|cost|spent|paid|gave)\\s+${ABOUT}${NUMBER}${STOP}`,
);

/** "Edit $12 coffee to travel" says where an entry that is there should go. */
const GOES_TO = /\b(?:to|into|under|as)\s+\p{L}/iu;

/** "At $12 for lunch" was "add $12 for lunch" before a phone wrote it down. */
export function heardAdd(text: string): string {
  const heard = HEARD.exec(text);
  if (!heard) return text;
  const [word, after] = [heard[1]!, heard[3]!];
  if (ANOTHER.test(after)) return text;
  if (/^edit$/i.test(word) && GOES_TO.test(after)) return text;
  if (/^had$/i.test(word) && !/^\s*(?:for|on|at|from)\b/i.test(after)) return text;
  return `${/^[A-Z]/.test(word) ? 'Add' : 'add'}${text.slice(word.length)}`;
}

/** "Got $100 from dad" is money that came in, "got 2 coffees" isn't. */
export const GOT_MONEY = pattern(`\\bgot\\s+(?:paid\\b|(?:${MONEY_SAID}|${NUMBER})${STOP})`);

const currencyOf = (said: string): CurrencyCode | null =>
  MONEY.find(([code, sign, words]) =>
    pattern(`^(?:${code}|${words}${sign ? `|${sign}` : ''})$`).test(said),
  )?.[0] ?? null;

function valueOf(number: string): number {
  let total = 0;
  let part = 0;
  for (const word of number.toLowerCase().match(/[\d.,]+|[a-z]+/g) ?? []) {
    const scale = SCALES.get(word) ?? SCALES.get(word.replace(/s$/, ''));
    if (scale === 100) part = (part || 1) * 100;
    else if (scale) {
      total += (part || 1) * scale;
      part = 0;
    } else part += NUMBERS.get(word) ?? (/\d/.test(word) ? Number(word.replace(/,/g, '')) : 0);
  }
  return total + part;
}

/** As the number pad takes it: digits stay as they were typed, words become digits. */
function typed(number: string, cents?: string): string {
  const plain = number.replace(/,/g, '').replace(/^\./, '0.');
  if (!cents && /^[\d.]+$/.test(plain)) return plain;
  return (valueOf(number) + (cents ? valueOf(cents) / 100 : 0)).toFixed(2).replace(/\.00$/, '');
}

export interface Amount {
  amount: string | null;
  /** Null when none was said. */
  currency: CurrencyCode | null;
}

/** "Two fifty rupees" are 250. "Two twenty dollar notes" are two notes. */
const HUNDREDS = new RegExp(`\\b${PAIR}(?= (?:dollars|bucks|rupees|rs|euros|pounds)\\b)`, 'gi');
/** Nothing but a number: "Twelve.", "it was about forty five". */
const ALONE = pattern(
  `^\\s*(?:(?:it|that)(?:'s| was| is| cost)(?: me)? )?${ABOUT}(${NUMBER})[.\\s]*$`,
);

export function takeAmount(said: Said): Amount {
  said.text = said.text.replace(
    HUNDREDS,
    (_said, hundreds: string, rest: string) => `${valueOf(hundreds)}${valueOf(rest)}`,
  );
  const signed = pattern(SIGNED).exec(said.text);
  const named = pattern(NAMED).exec(said.text);
  if (signed && (!named || signed.index < named.index)) {
    said.cut(signed);
    const money = signed[1]!.replace('.', '');
    return { amount: typed(signed[2]!, signed[3]), currency: currencyOf(money) };
  }
  if (named) {
    said.cut(named);
    return {
      amount: typed(named[1]!, named[4]),
      currency: currencyOf((named[2] ?? named[3])!),
    };
  }
  let amount = takeSpent(said);
  const cents = !amount && said.take(pattern(`(?<![\\w.,-])(${COUNT})\\s*(cents?|paise)\\b`));
  if (cents)
    return {
      amount: typed('0', cents[1]),
      currency: cents[2]!.toLowerCase() === 'paise' ? 'INR' : 'USD',
    };
  amount ??= takeOnly(said);
  if (!amount) {
    const alone = said.take(ALONE);
    if (alone) amount = typed(alone[1]!);
  }
  const inWhat = amount && said.take(pattern(`\\bin\\s+(${WORD})\\b`))?.[1];
  return { amount, currency: inWhat ? currencyOf(inWhat) : null };
}

/** "Spent 20 on", "add fifty for". Not "add one for", which speaks of an entry. */
function takeSpent(said: Said): string | null {
  const spent = said.take(
    pattern(
      `\\b(?:spent|spend|paid|pay|gave|cost|received|earned|expense|cash|add|log|record|enter)\\s+${ABOUT}(?!one\\b)(${NUMBER})${STOP}`,
    ),
  );
  return spent && typed(spent[1]!);
}

/** The only number that can be the amount. When there are more, it is asked for. */
function takeOnly(said: Said): string | null {
  const numbers = [
    ...said.text.matchAll(new RegExp(`(?<![\\w-])(${DIGITS}${SCALE}*)\\b(?!-)`, 'giu')),
  ];
  // "2 coffees for 9" says 9.
  const counted = (n: RegExpExecArray) =>
    /^\s+\p{L}+s\b/iu.test(said.text.slice(n.index + n[0].length));
  const left = numbers.length === 1 ? numbers : numbers.filter((n) => !counted(n));
  return left.length === 1 ? typed(said.cut(left[0]!)![1]!) : null;
}

/** "4 50" as well, and "12:50", which is how a phone may write it down. Not "at 6 30" or "6:30 pm". */
const EITHER = pattern(
  `(?<![\\w.,:-]|\\b(?:at|around|by) )(\\d{1,2}|${TWO_DIGITS}|${ONE})[ :](\\d\\d|${TWO_DIGITS})(?![\\w:]|[.,]\\d|\\s*[ap]\\.?m\\b)`,
);

/** "Twelve fifty" is 12.50 to one and 1250 to another. Both, to ask which. */
export function takeEither(said: Said): [string, string] | null {
  const pair = said.take(EITHER);
  if (!pair) return null;
  const [whole, rest] = [valueOf(pair[1]!), String(valueOf(pair[2]!)).padStart(2, '0')];
  return [`${whole}.${rest}`, `${whole}${rest}`];
}
