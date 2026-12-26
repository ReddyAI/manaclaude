import {
  addDays,
  dayOfWeek,
  daysBetween,
  type Category,
  type CurrencyCode,
  type FinanceDataset,
  type Id,
  type LocalDate,
} from '@manaclaude/shared';
import { AMOUNT_FIRST, GOT_MONEY, HAD_FOR, heardAdd, SEVERAL, takeAmount } from './amount';
import { Said } from './said';

/**
 * Reads "add an expense of $45 at Shell for gas yesterday at 6:30 pm" on the
 * device, so the most common command needs no AI. It takes only what is said;
 * whatever is missing is asked for.
 */

export interface CashCommand {
  /** As typed on the number pad: "45" or "12.50". */
  amount: string | null;
  currency: CurrencyCode | null;
  income: boolean;
  /** Null when no day was said. */
  date: LocalDate | null;
  /** The day that was said, when it hasn't come yet. */
  later: LocalDate | null;
  /** "last month": some day, but which one has to be asked. */
  someDay: string | null;
  /** "6:30 PM", or "8" when that could be either half of the day. */
  time: string | null;
  /** Where the money went or came from, else what it was for. */
  name: string | null;
  /** What it was for, when there is a shop as well. */
  what: string | null;
  /** What was asked to be noted: "note that it was dinner with friends". */
  note: string | null;
  categoryId: Id | null;
  /** The category was worked out from the words, not named. */
  guessed: boolean;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY =
  '(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)';
const COUNTS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};
const NINE = 'first second third fourth fifth sixth seventh eighth ninth'.split(' ');
/** The days of a month in words. */
const NTH = [
  ...NINE,
  ...'tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth'.split(' '),
  ...'seventeenth eighteenth nineteenth twentieth'.split(' '),
  ...NINE.map((word) => `twenty[ -]${word}`),
  'thirtieth',
  'thirty[ -]first',
];
/** "on the first", "December twenty-fifth". Not "the first aid kit". */
const NTH_SAID = new RegExp(
  `\\b(on|the|${MONTH})\\s+(${NTH.join('|')})\\b(?!\\s+(?!of|for|at|from|to|in|with|on)\\w)`,
  'i',
);
const PART_OF_DAY = '(?:\\s+(?:morning|afternoon|evening|night))?';
/** Some day, and nothing says which. "Rent for this month" is what it was for. */
const SOME_DAY =
  /(?<!\bfor\s+)\b(?:(?:last|this)\s+(?:week|weekend|month|year)|(?:the\s+)?other\s+day|recently|(?:a\s+)?(?:few|couple(?:\s+of)?)\s+(?:day|week|month)s\s+(?:ago|back))\b/i;

/** Says more than one cash entry can hold, so it is the AI's to work out. */
const MORE =
  /\b(split|shar(?:e|ed|ing)|half|halves|budgets?|goals?|rules?|recurring|repeats?|every|monthly|weekly|yearly|transfer(?:red)?|subscriptions?|rename|delete|remove|receipts?|tags?|tagged|roommates?|owes?|owed|pa(?:y|id)(?: \w+)? back|then|also|and (?:mark|open|show|move|change|set|tell|check|attach|link|remind))\b/i;
/** "Add $500 to my savings account" moves money, and nothing was spent. */
const TO_ACCOUNT =
  /^(?!.*\b(?:expenses?|spent|paid|bought|purchase|payment|income|received)\b)(?:(?:please|hey|can you|could you)\s+)*(?:add|put|log|record|enter)\b.*\b(?:to|into)\s+(?:[^\s,.;]+\s+){0,3}?(?:accounts?|savings|checking|wallet|fund|balance)\b/i;
const QUESTION = /^(how|what|which|when|why|where|who|did|do|does|is|are|was|were)\b|\?\s*$/i;
/** Starts as something done to what is there already, or to the app. */
const TO_THE_APP =
  /^(?:(?:please|hey|can you|could you|now|go)\s+)*(?:show|open|find|search|look|filter|change|edit|move|mark|set|update|fix|correct|switch|turn|attach|link|match|assign|sort|tell|give me|remind|exclude|include|hide|ignore|review|approve|undo|cancel|pause|resume|stop|import|export|connect|sync|refresh|compare|check|make sure|call|use)\b/i;
/** Speaks of an entry that is there already: "the Venmo payment", "my last purchase". */
const THERE =
  /\b(?:the|that|this|those|these|my|last|latest)\s+(?:[^\s,.;]+\s+){0,4}?(?:payment|transaction|purchase|entry|charge|expense|deposit)s?\b/i;
/** New all the same, when it says how much: "add the $5 coffee expense". */
const NEW =
  /^(?:(?:please|hey|i|i've|just)\s+)*(?:add|log|record|enter|spent|paid|bought|got|gave)\b/i;
const FILED = /\b(?:to|under|in|into|as)\s+(?:the\s+)?[\p{L}& ]+[.!]?$/iu;
const ENTRY =
  /\b(?:add|log|record|enter|note|put|save|create|make)\b.*\b(?:expenses?|spending|cash|purchase|payment|income|transaction|entry)\b|\b(?:spent|paid|bought|received|earned|gave)\b|\bgot\b.*\bfrom\b/i;
const INCOME =
  /\b(received|earned|income|refund(?:ed)?|gave me|paid me|pays me|got (?:some )?(?:money|cash)|got (?:\w+ ){0,2}?(?:pay ?check|salary|bonus|wages|stipend|cash ?back|gift of))\b/i;

/** Said before what is meant: "okay, can you please". */
export const LEAD =
  /^(?:(?:ok(?:ay)?|so|well|hey|um+|uh+|yes|yeah|please|now|and|just|passbook|(?:can|could|would|will) you|i (?:want|need|would like) (?:you )?to|i'd like (?:you )?to|let's)\b[\s,]*)+/i;
/** "Can you add $20 for lunch?" asks for something to be done, and dictation gives it a question mark. */
const ASKED_NICELY =
  /^(?:(?:ok(?:ay)?|so|hey|please)[\s,]+)*(?:can|could|would|will) you (?:please |just )?(?:add|log|record|enter|put|note|save|create|make|set|change|edit|move|delete|remove|open|mark|split|share|tag|rename|turn|switch|go)\b/i;

export const isQuestion = (text: string): boolean =>
  !ASKED_NICELY.test(text.trim()) && QUESTION.test(text.trim());

/** Said before the request itself, and no part of what was heard wrong. */
const BEFORE =
  /^(?:(?:ok(?:ay)?|so|well|hey|um+|uh+|yes|yeah|please|now|just|passbook|(?:can|could) you)\b[\s,]*)+/i;

/** What you said, where a phone writes "at $12 for lunch" for "add $12 for lunch". */
export function asMeant(text: string): string {
  const before = BEFORE.exec(text)?.[0] ?? '';
  return before + heardAdd(text.slice(before.length));
}

/** Ways to pay that the bank or the app itself reports. */
const NOT_CASH =
  '(?:(?<!gift )card|visa|mastercard|amex|zelle|venmo|cash app|paypal|upi|gpay|google pay|apple pay|phonepe|paytm|(?:checking|savings|current|salary|bank|nre|nro) account)';

export const paidByCard = (text: string): boolean =>
  new RegExp(`\\b${NOT_CASH}\\b`, 'i').test(text);

/** True for something this file can do from start to end. */
export function isCashCommand(text: string): boolean {
  const said = text.trim().replace(LEAD, '');
  if (isQuestion(text) || TO_THE_APP.test(said) || MORE.test(said) || TO_ACCOUNT.test(said))
    return false;
  // "Add a note to ..." is about what is there, "..., note that it was a gift" isn't.
  if (/^(?:please\s+)?(?:add|put|write)\s+(?:an?\s+|the\s+)?note\b/i.test(said)) return false;
  if (
    THERE.test(said) &&
    !(NEW.test(said) && !FILED.test(said) && takeAmount(new Said(said)).amount)
  )
    return false;
  if (SEVERAL.test(said.replace(NOTE, ''))) return false;
  return ENTRY.test(said) || AMOUNT_FIRST.test(said) || HAD_FOR.test(said);
}

/** Which half of the day an hour is in when that isn't said. Null when it could be either. */
function halfOf(hour: number, text: string): 'AM' | 'PM' | null {
  if (/\b(?:morning|breakfast)\b/i.test(text)) return hour === 12 ? null : 'AM';
  const small = hour === 12 || hour < 5;
  if (/\b(?:last night|tonight|at night|midnight)\b/i.test(text)) return small ? null : 'PM';
  if (/\b(?:afternoon|evening|night|dinner)\b/i.test(text)) return 'PM';
  // Hardly anything is bought between one and six in the morning.
  return small || hour < 7 ? 'PM' : null;
}

function takeTime(said: Said): string | null {
  const word = said.take(/\b(?:at\s+|around\s+)?(noon|midnight)\b/i)?.[1]?.toLowerCase();
  if (word) return word === 'noon' ? '12:00 PM' : '12:00 AM';
  const clock = said.take(
    /\b(?:at\s+|around\s+|about\s+|by\s+)?(\d{1,2})(?::(\d{2}))?\s*(a|p)\.?\s?m\b\.?/i,
  );
  if (clock && Number(clock[1]) >= 1 && Number(clock[1]) <= 12)
    return `${Number(clock[1])}:${clock[2] ?? '00'} ${clock[3]!.toUpperCase()}M`;
  const whole = said.text;
  const day = said.take(/\b(?:at\s+|around\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (!day) return null;
  const hour = Number(day[1]);
  const said24 = hour === 0 || hour > 12 || day[1]!.startsWith('0');
  const half = said24 ? (hour < 12 ? 'AM' : 'PM') : halfOf(hour, whole);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${day[2]}${half ? ` ${half}` : ''}`;
}

/** "at 1": the hour alone. Read once the amount is known, which it could be mistaken for. */
function takeHour(said: Said, whole: string): string | null {
  const hour = Number(
    said.take(
      /\b(?:at|around|about|by)\s+(1[0-2]|[1-9])(?:\s*o'?clock)?(?=\s*(?:$|[,.;!]|(?:for|on|in|at|with|from|to|and)\b))/i,
    )?.[1],
  );
  if (!hour) return null;
  const half = halfOf(hour, whole);
  return half ? `${hour}:00 ${half}` : String(hour);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A real day, or null for 31 February. */
function dayOf(year: number, month: number, day: number): LocalDate | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? `${year}-${pad(month)}-${pad(day)}`
    : null;
}

/** The last time this day of the year came. One a few days off is meant as this year's. */
function lastTime(month: number, day: number, today: LocalDate): LocalDate | null {
  const year = Number(today.slice(0, 4));
  const now = dayOf(year, month, day);
  if (!now || now <= today) return now;
  return daysBetween(today, now) <= 45 ? now : dayOf(year - 1, month, day);
}

function takeDate(said: Said, today: LocalDate): LocalDate | null {
  if (said.take(/\b(?:the\s+)?day before yesterday\b/i)) return addDays(today, -2);
  if (said.take(/\btomorrow\b/i)) return addDays(today, 1);
  if (said.take(new RegExp(`\\b(?:yesterday${PART_OF_DAY}|last night)\\b`, 'i')))
    return addDays(today, -1);
  if (
    said.take(
      new RegExp(
        `\\b(?:today${PART_OF_DAY}|tonight|just now|right now|earlier|this (?:morning|afternoon|evening)|(?:\\d+|an?|half an|two|three|a few) (?:minute|min|hour|hr)s? (?:ago|back))\\b`,
        'i',
      ),
    )
  )
    return today;
  const ago = said.take(/\b(\d+|an?|one|two|three|four|five|six)\s+(day|week)s?\s+(?:ago|back)\b/i);
  if (ago) {
    const count = COUNTS[ago[1]!.toLowerCase()] ?? Number(ago[1]);
    return addDays(today, -count * (ago[2]!.toLowerCase() === 'week' ? 7 : 1));
  }
  said.text = said.text.replace(NTH_SAID, (_all, before: string, ...rest: string[]) => {
    // The month in it is a group of its own.
    const word = rest[1]!.toLowerCase().replace('-', ' ');
    return `${before} ${NTH.findIndex((n) => n.replace('[ -]', ' ') === word) + 1}th`;
  });
  const iso = said.take(/\b(?:on\s+)?(\d{4})-(\d{1,2})-(\d{1,2})\b/i);
  if (iso) return dayOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const named =
    said.take(
      new RegExp(
        `\\b(?:on\\s+)?${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?`,
        'i',
      ),
    ) ?? null;
  if (named) return monthDay(named[1]!, named[2]!, named[3], today);
  const turned = said.take(
    new RegExp(
      `\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4})\\b|\\b)?`,
      'i',
    ),
  );
  if (turned) return monthDay(turned[2]!, turned[1]!, turned[3], today);
  const slashed = said.take(/\b(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/i);
  if (slashed) {
    // Month first, as in the US, unless that can't be one.
    const dayFirst = Number(slashed[1]) > 12;
    const month = Number(slashed[dayFirst ? 2 : 1]);
    const day = Number(slashed[dayFirst ? 1 : 2]);
    const year = slashed[3];
    return year
      ? dayOf(Number(year.length === 2 ? `20${year}` : year), month, day)
      : lastTime(month, day, today);
  }
  const weekday = said.take(new RegExp(`\\b(?:on\\s+)?(last\\s+|this\\s+)?${WEEKDAY}\\b`, 'i'));
  if (weekday) {
    const wanted = DAYS.indexOf(weekday[2]!.slice(0, 3).toLowerCase());
    const back = (dayOfWeek(today) - wanted + 7) % 7;
    return addDays(today, -(back === 0 && /last/i.test(weekday[1] ?? '') ? 7 : back));
  }
  // "on the 15th", "on 15th". 5th Avenue is a street.
  const nth = said.take(
    /\b(?:on\s+(?:the\s+)?|the\s+)(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:ave|st|street|road|rd|floor)\w*)/i,
  );
  if (nth) {
    const month = Number(today.slice(5, 7));
    const year = Number(today.slice(0, 4));
    const now = dayOf(year, month, Number(nth[1]));
    if (now && now <= today) return now;
    return month === 1
      ? dayOf(year - 1, 12, Number(nth[1]))
      : dayOf(year, month - 1, Number(nth[1]));
  }
  return null;
}

function monthDay(month: string, day: string, year: string | undefined, today: LocalDate) {
  const m = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  return year ? dayOf(Number(year), m, Number(day)) : lastTime(m, Number(day), today);
}

// Categories ------------------------------------------------------------------

/** Everyday words, and what a category for them is usually called. */
const WORDS: readonly (readonly [RegExp, RegExp])[] = [
  [/\b(coffee|latte|espresso|cappuccino|chai|tea|cafe|starbucks|dunkin)\b/i, /coffee|cafe|tea\b/i],
  [
    /\b(grocer(?:y|ies)|vegetables?|fruits?|milk|eggs|supermarket|walmart|kroger|costco|aldi|kirana)\b/i,
    /grocer/i,
  ],
  [
    /\b(lunch|dinner|breakfast|brunch|meals?|food|snacks?|restaurant|pizza|burgers?|tacos?|sandwich|sushi|noodles|salad|biryani|dosa|samosas?|donuts?|bagels?|ice cream|juice|beer|wine|vending|chipotle|takeout|drinks?)\b/i,
    /restaurant|dining|eating|food/i,
  ],
  [/\b(gas|petrol|fuel|diesel|shell|exxon|chevron)\b/i, /\bgas\b|fuel|petrol/i],
  [
    /\b(uber|lyft|ola|taxi|cab|auto|rickshaw|bus|train|metro|subway|ride|fare)\b/i,
    /ride|taxi|transit|transport/i,
  ],
  [/\b(car wash|parking|toll|mechanic|oil change|tires?)\b/i, /\bcar\b|auto|vehicle|parking/i],
  [/\b(movies?|cinema|concert|games?|bowling|tickets?)\b/i, /entertain|fun|movie/i],
  [/\b(gifts?|donation|temple|church|charity|present)\b/i, /gift|donat|charit/i],
  [
    /\b(doctor|medicines?|pharmacy|dentist|hospital|clinic|cvs|walgreens)\b/i,
    /health|medical|pharm/i,
  ],
  [/\b(gym|yoga|fitness)\b/i, /fitness|gym|sport/i],
  [/\b(haircut|salon|barber|laundry)\b/i, /personal|care|household/i],
  [/\b(maid|cleaner|cleaning|detergent)\b/i, /household|home|clean/i],
  [/\b(flights?|hotels?|airbnb|visa fee|luggage)\b/i, /travel|trip/i],
  [/\b(clothes|clothing|shoes|shirt|amazon|target|electronics)\b/i, /shopping|cloth/i],
  [/\b(electricity|power bill|water bill)\b/i, /utilit/i],
  [/\b(rent)\b/i, /^rent/i],
  [/\b(phone|internet|wifi|recharge)\b/i, /internet|phone|mobile/i],
  [/\b(salary|paycheck|wages)\b/i, /paycheck|salary/i],
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stem = (word: string) => word.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
const wordsOf = (text: string) =>
  text
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2)
    .map(stem);

/** "costco" is what "Costco Wholesale" is called. "auto" is only a part of "Auto loan interest". */
function isCalled(name: string, wanted: string): boolean {
  if (!name.toLowerCase().includes(wanted)) return false;
  const parts = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  const [all, some] = [parts(name), parts(wanted)];
  return some.length * 2 >= all.length && ` ${all.join(' ')} `.includes(` ${some.join(' ')} `);
}

/** Categories an entry can go in. */
export const usable = (data: Pick<FinanceDataset, 'categories'>, income: boolean): Category[] =>
  data.categories.filter((c) => !c.archived && c.kind === (income ? 'income' : 'expense'));

/** The category these words point to: by its name, by where you bought before, or by everyday words. */
export function guessCategory(
  words: string,
  data: Pick<FinanceDataset, 'categories' | 'transactions'>,
  income: boolean,
): Id | null {
  const list = usable(data, income);
  const said = new Set(wordsOf(words));
  if (said.size === 0) return null;
  const named = list.find((c) => {
    const parts = wordsOf(c.name).filter((w) => w !== 'and' && w !== 'the');
    return (
      parts.length > 0 && parts.some((w) => said.has(w)) && (parts.length < 3 || said.size > 1)
    );
  });
  // Where this name was bought from before counts more than a word it happens to share.
  const wanted = words.trim().toLowerCase();
  const seen = new Map<Id, number>();
  if (wanted.length > 2)
    for (const t of data.transactions) {
      if (!t.categoryId || t.amount < 0 === income || t.isSplitParent) continue;
      if (isCalled(t.name, wanted)) seen.set(t.categoryId, (seen.get(t.categoryId) ?? 0) + 1);
    }
  const usual = [...seen].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (usual && list.some((c) => c.id === usual)) return usual;
  if (named) return named.id;
  const one = words.replace(/(\p{L}{3,})s\b/gu, '$1');
  for (const [word, called] of WORDS)
    if (word.test(words) || word.test(one)) {
      const found = list.find((c) => called.test(c.name));
      if (found) return found.id;
    }
  return null;
}

/** The category an answer names: "groceries", "Restaurants". */
export function categoryNamed(
  answer: string,
  data: Pick<FinanceDataset, 'categories' | 'transactions'>,
  income: boolean,
): Id | null {
  const wanted = answer.trim().toLowerCase();
  const list = usable(data, income);
  return (
    list.find((c) => c.name.toLowerCase() === wanted)?.id ??
    (wanted.length > 2 ? list.find((c) => c.name.toLowerCase().includes(wanted))?.id : undefined) ??
    guessCategory(answer, data, income)
  );
}

function takeCategory(said: Said, list: readonly Category[]): Id | null {
  for (const c of [...list].sort((a, b) => b.name.length - a.name.length))
    if (
      said.take(
        new RegExp(
          `\\b(?:under|in|into|as|to|category)\\s+(?:the\\s+|category\\s+)?${escape(c.name)}(?:\\s+category)?\\b`,
          'i',
        ),
      )
    )
      return c.id;
  return null;
}

// Names -----------------------------------------------------------------------

const FILLER =
  /\b(?:please|can you|could you|hey|add|log|record|enter|note(?: down)?|put(?: down)?|save|create|make|new|expenses?|spending|purchase|payment|transaction|entry|income|cash|i|i've|we|me|my|spent|paid|bought|got|received|earned|gave|had|ate|took|grabbed|ordered|cost|worth|of|was|were|is|it|this|that|which|an?|the|some|and|with|by|in|so|ok(?:ay)?|like|about|around|only|just|almost|nearly)\b/gi;

function tidy(text: string | undefined | null, capital = true): string | null {
  const words = (text ?? '')
    .replace(/^[\s,.;:!-]+|[\s,.;:!-]+$/g, '')
    .replace(/^(?:an?|the|my|some|our)\s+/i, '')
    .replace(/\s+(?:(?:in|with|by|using)\s+)?cash$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words) return null;
  return capital ? words.charAt(0).toUpperCase() + words.slice(1) : words;
}

/** ", and note that it was with friends", "with a note: for the trip" */
const NOTE =
  /(?:[,.;]\s*|\s+)(?:and\s+|with\s+)*(?:(?:add|write|put)\s+)?(?:an?\s+|the\s+)?note(?:\s*:|\s+(?:that|saying|says|it as|down))?\s+(?!down\b)(.+)$/i;

const STOP =
  '(?=\\s+(?:for|on|to|at|from|in cash|with cash|by cash|(?:and\\s+)?(?:it|that|which)\\s+(?:was|is|cost)|and\\s+(?:put|file)\\s+it)\\b|[,;]|\\.(?:\\s|$)|$)';

export function readCash(
  text: string,
  data: Pick<FinanceDataset, 'categories' | 'transactions'>,
  today: LocalDate,
): CashCommand {
  const said = new Said(
    text
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
      .replace(LEAD, '')
      .replace(/[?!]+$/, ''),
  );
  const note = tidy(said.take(NOTE)?.[1]);
  const income = INCOME.test(said.text) || GOT_MONEY.test(said.text);
  const whole = said.text;
  const clock = takeTime(said);
  const day = takeDate(said, today);
  const someDay = day ? null : (said.take(SOME_DAY)?.[0].toLowerCase() ?? null);
  // The price of one isn't what was paid, so the whole is asked for.
  const each = said.take(/\b(?:each|apiece|per (?:person|head|piece))\b/i);
  const { amount, currency } = takeAmount(said);
  const time = clock ?? takeHour(said, whole);
  said.take(/\b(?:in the (?:morning|afternoon|evening)|at night)\b/i);
  // It goes in the cash wallet anyway.
  said.take(/\b(?:to|into|in|from)\s+(?:my\s+|the\s+)?(?:cash\s+(?:account|wallet)|wallet)\b/i);
  let categoryId = takeCategory(said, usable(data, income));
  // How it was paid is not where or what for.
  said.take(
    new RegExp(
      `\\b(?:with|on|using|by|from|via|through|in|into|to)\\s+(?:\\w+\\s+){0,3}?${NOT_CASH}\\b`,
      'i',
    ),
  );
  said.text = said.text.replace(/\s+/g, ' ').trim();
  const place = tidy(
    (said.take(new RegExp(`(?:\\b(?:at|from)\\s+|@\\s*)(.+?)${STOP}`, 'i')) ??
      (income ? null : said.take(new RegExp(`\\bto\\s+(.+?)${STOP}`, 'i'))))?.[1],
  );
  const forWhat = said.take(new RegExp(`\\b(?:for|on)\\s+(.+?)${STOP}`, 'i'))?.[1];
  const reason = tidy(forWhat);
  const left = tidy(said.text.replace(/\b(?:at|from|to|for|on)\s*$/i, '').replace(FILLER, ' '));
  const guess = (words: string | null) => (words ? guessCategory(words, data, income) : null);
  // "Gift for mom": the first word says what it was, and the last alone wouldn't.
  const both = Boolean(reason && left && !guess(reason) && guess(left));
  const what = both ? `${left} for ${tidy(forWhat, false)}` : (reason ?? left);
  const guessed = categoryId === null;
  categoryId ??= (both ? guess(left) : guess(what)) ?? guess(place);
  // "Groceries" alone is the category, which an entry without a name is called anyway.
  const plain = data.categories.find((c) => c.id === categoryId)?.name.toLowerCase();
  const onlyCategory = !place && what?.toLowerCase() === plain;
  return {
    amount: !each && amount !== null && Number(amount) > 0 ? amount : null,
    currency,
    income,
    date: day !== null && day <= today ? day : null,
    later: day !== null && day > today ? day : null,
    someDay,
    time,
    name: onlyCategory ? null : (place ?? what),
    what: place ? what : null,
    note,
    categoryId,
    guessed: guessed && categoryId !== null,
  };
}

/** Fills in what was missing from an answer, and leaves what was already said. */
export function withAnswer(
  known: CashCommand,
  answer: string,
  data: Pick<FinanceDataset, 'categories' | 'transactions'>,
  today: LocalDate,
): CashCommand {
  const more = readCash(answer, data, today);
  const place = known.name ?? more.name;
  return {
    amount: known.amount ?? more.amount,
    currency: known.currency ?? more.currency,
    income: known.income,
    date: known.date ?? more.date,
    later: (known.date ?? more.date) ? null : (more.later ?? known.later),
    someDay: (known.date ?? more.date ?? more.later) ? null : (known.someDay ?? more.someDay),
    time: known.time ?? more.time,
    name: place,
    what: known.what ?? (known.name ? null : more.what),
    note: known.note ?? more.note,
    categoryId: known.categoryId ?? more.categoryId,
    guessed: known.categoryId ? known.guessed : more.guessed,
  };
}
