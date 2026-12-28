import {
  formatMoney,
  formatMonth,
  formatShortDate,
  todayLocal,
  type Change,
  type ChangeKind,
  type ChangeWho,
  type CurrencyCode,
} from '@manaclaude/shared';
import type { IconName } from '../../design/components/Icon';
import type { Lookups } from '../../data/selectors';
import { kindLabel } from '../transactions/edit';

/** The record of changes in words: who, what, and each field with what it was before. */

const WHO: Record<ChangeWho, string> = {
  you: 'You',
  assistant: "The app's assistant",
  app: 'A connected app',
  sync: 'Bank sync',
  night: 'Night jobs',
  import: 'Import',
  outside: 'Outside the app',
};

export function whoText({ who, byName }: Pick<Change, 'who' | 'byName'>): string {
  if (!byName) return WHO[who];
  if (who === 'app') return byName;
  if (who === 'sync') return `${byName}, by its sync`;
  if (who === 'outside') return `${WHO.outside}, on ${byName}`;
  return `${WHO[who]}, on ${byName}`;
}

/** What Activity can be narrowed to. */
export const WHO_FILTERS: readonly { who: ChangeWho; label: string }[] = [
  { who: 'you', label: 'You' },
  { who: 'assistant', label: 'Assistant' },
  { who: 'app', label: 'Connected apps' },
  { who: 'sync', label: 'Syncs' },
  { who: 'night', label: 'Night jobs' },
  { who: 'import', label: 'Imports' },
];
export const KIND_FILTERS: readonly { id: string; label: string; kinds: readonly ChangeKind[] }[] =
  [
    { id: 'transactions', label: 'Transactions', kinds: ['transaction', 'transfer', 'money_back'] },
    { id: 'categories', label: 'Categories', kinds: ['category', 'category_group', 'tag'] },
    { id: 'rules', label: 'Rules', kinds: ['rule'] },
    { id: 'budgets', label: 'Budgets', kinds: ['budget'] },
    { id: 'bills', label: 'Bills', kinds: ['bill'] },
    { id: 'accounts', label: 'Accounts', kinds: ['account', 'connection'] },
    { id: 'goals', label: 'Goals', kinds: ['goal'] },
    { id: 'people', label: 'People', kinds: ['person'] },
    { id: 'passes', label: 'Gift cards', kinds: ['pass'] },
    { id: 'settings', label: 'Settings', kinds: ['settings'] },
    { id: 'sign-in', label: 'Sign-ins', kinds: ['sign_in', 'key'] },
    { id: 'runs', label: 'Whole runs', kinds: ['run'] },
  ];

const NOUN: Record<ChangeKind, string> = {
  transaction: 'transaction',
  account: 'account',
  transfer: 'transfer link',
  money_back: 'money back',
  category: 'category',
  category_group: 'category group',
  tag: 'tag',
  person: 'person',
  merchant: 'shop',
  rule: 'rule',
  budget: 'budget',
  goal: 'goal',
  bill: 'bill',
  pass: 'card',
  connection: 'connection',
  settings: 'settings',
  sign_in: 'sign-in',
  key: 'key',
  run: 'run',
};

export const KIND_ICON: Record<ChangeKind, IconName> = {
  transaction: 'list',
  account: 'landmark',
  transfer: 'arrow-left-right',
  money_back: 'undo-2',
  category: 'tag',
  category_group: 'tag',
  tag: 'bookmark',
  person: 'users',
  merchant: 'shopping-bag',
  rule: 'funnel',
  budget: 'chart-pie',
  goal: 'flag',
  bill: 'repeat',
  pass: 'gift',
  connection: 'link',
  settings: 'settings',
  sign_in: 'shield',
  key: 'key-round',
  run: 'refresh-cw',
};

const VERB = { added: 'Added', changed: 'Changed', deleted: 'Deleted' } as const;

function runText({ what, who, title }: Change): string {
  if (what === 'undone') return `Took back the import ${title ?? ''}`.trim();
  if (what === 'restored')
    return title
      ? `Put back the backup of ${formatShortDate(todayLocal(new Date(title)))}`
      : 'Put back a backup';
  if (who === 'import') return `Imported ${title ?? 'a file'}`;
  if (who === 'night') return 'Finished the jobs of the night';
  return `Synced ${title ?? 'a connection'}`;
}

function signInText({ what, title }: Change): string {
  const where = title ? ` on ${title}` : '';
  switch (what) {
    case 'turned_on':
      return `Turned on two-step sign-in${where}`;
    case 'turned_off':
      return 'Turned off two-step sign-in';
    case 'new_codes':
      return 'Made new backup codes';
    case 'refused':
      return `Refused a wrong code${title ? ` from ${title}` : ''}`;
    case 'signed_out':
      return `Signed out ${title ?? 'a device'}`;
    default:
      return `Let in ${title ?? 'a device'}`;
  }
}

/** One change in a sentence. */
export function changeText(change: Change): string {
  const { what, kind, title } = change;
  if (kind === 'run') return runText(change);
  if (kind === 'sign_in') return signInText(change);
  if (kind === 'key')
    return what === 'deleted' ? `Took back the key of ${title}` : `Gave ${title} a key`;
  if (kind === 'settings') return 'Changed settings';
  if (kind === 'connection') return `${what === 'deleted' ? 'Removed' : 'Connected'} ${title}`;
  if (what !== 'added' && what !== 'changed' && what !== 'deleted') return NOUN[kind];
  // "Changed Greenleaf Florist" says enough: the icon says what it is.
  if (kind === 'transaction' && what === 'changed') return `Changed ${title ?? 'a transaction'}`;
  // A budget's title ends in its month, as "Groceries 2026-12".
  const called =
    kind === 'budget'
      ? title?.replace(/ (\d{4}-\d{2})$/, (_, m: string) => ` for ${formatMonth(m)}`)
      : title;
  return [VERB[what], what === 'added' ? 'the' : null, NOUN[kind], called]
    .filter(Boolean)
    .join(' ');
}

const COUNTS: Record<string, [one: string, many: string]> = {
  accounts: ['new account', 'new accounts'],
  added: ['new entry', 'new entries'],
  changed: ['changed', 'changed'],
  removed: ['removed', 'removed'],
  copied: ['matched to one you had', 'matched to ones you had'],
  skipped: ['skipped', 'skipped'],
  trades: ['new trade', 'new trades'],
  newBills: ['new bill found', 'new bills found'],
  transaction: ['transaction changed', 'transactions changed'],
  bill: ['bill changed', 'bills changed'],
};

/** "12 new entries, 3 changed" */
export function countsText(counts: Record<string, number> | undefined): string {
  const said = Object.entries(counts ?? {}).map(([what, n]) => {
    const words = COUNTS[what] ?? [`${what} changed`, `${what} changed`];
    return `${n} ${n === 1 ? words[0] : words[1]}`;
  });
  return said.length > 0 ? said.join(', ') : 'Nothing new';
}

/** Why the AI chose what it did. */
export function whyText({ detail }: Change): string | null {
  if (!detail || (!detail.reason && !detail.model)) return null;
  const sure =
    detail.confidence === undefined ? null : `${Math.round(detail.confidence * 100)}% sure`;
  const by = detail.model
    ? [`Chosen by AI (${detail.model})`, sure].filter(Boolean).join(', ')
    : null;
  return [by, detail.reason].filter(Boolean).join(': ');
}

// -- fields ---------------------------------------------------------------------------

type Shows =
  | 'text'
  | 'money'
  | 'date'
  | 'month'
  | 'yes'
  | 'category'
  | 'group'
  | 'account'
  | 'accounts'
  | 'transaction'
  | 'tags'
  | 'kind'
  | 'percent'
  /** There or not. */
  | 'there'
  /** Too long for a line: only that it changed. */
  | 'only';

type Fields = Record<string, [label: string, shows: Shows]>;

const MONEY_LINK: Fields = {
  outTransactionId: ['Money out', 'transaction'],
  inTransactionId: ['Money in', 'transaction'],
  status: ['State', 'text'],
};
/** The fields worth a line. What the app keeps for itself stays out of the list. */
const FIELDS: Partial<Record<ChangeKind, Fields>> = {
  transaction: {
    name: ['Name', 'text'],
    amount: ['Amount', 'money'],
    date: ['Date', 'date'],
    categoryId: ['Category', 'category'],
    accountId: ['Account', 'account'],
    kind: ['Kind', 'kind'],
    notes: ['Notes', 'text'],
    tagIds: ['Tags', 'tags'],
    pending: ['Pending', 'yes'],
    excluded: ['Left out of reports', 'yes'],
    reviewed: ['Reviewed', 'yes'],
    isSplitParent: ['Split', 'yes'],
    transferLinkId: ['Transfer', 'there'],
    receiptId: ['Receipt', 'there'],
    recurringId: ['Bill', 'there'],
  },
  account: {
    name: ['Name', 'text'],
    institutionName: ['Bank', 'text'],
    type: ['Type', 'text'],
    balance: ['Balance', 'money'],
    creditLimit: ['Limit', 'money'],
    interestRate: ['Interest', 'text'],
    nextPaymentDue: ['Next payment', 'date'],
    includeInNetWorth: ['In net worth', 'yes'],
    hidden: ['Hidden', 'yes'],
    isDefaultCash: ['Default for cash', 'yes'],
    connectionId: ['Connection', 'there'],
  },
  transfer: MONEY_LINK,
  money_back: {
    purchaseId: ['Purchase', 'transaction'],
    creditId: ['Money in', 'transaction'],
    status: ['State', 'text'],
    amount: ['Amount', 'money'],
    kind: ['Kind', 'text'],
  },
  category: {
    name: ['Name', 'text'],
    groupId: ['Group', 'group'],
    excludeFromBudget: ['Left out of budgets', 'yes'],
    archived: ['Archived', 'yes'],
    icon: ['Icon', 'text'],
    color: ['Colour', 'only'],
  },
  category_group: { name: ['Name', 'text'] },
  tag: { name: ['Name', 'text'], color: ['Colour', 'only'] },
  person: { name: ['Name', 'text'], color: ['Colour', 'only'] },
  merchant: { name: ['Name', 'text'], defaultCategoryId: ['Usual category', 'category'] },
  rule: {
    name: ['Name', 'text'],
    enabled: ['On', 'yes'],
    conditions: ['When', 'only'],
    actions: ['Then', 'only'],
    priority: ['Order', 'text'],
  },
  budget: {
    amount: ['Amount', 'money'],
    rollover: ['Rolls over', 'yes'],
    flexType: ['Flex group', 'text'],
  },
  goal: {
    name: ['Name', 'text'],
    targetAmount: ['Target', 'money'],
    targetDate: ['By', 'date'],
    manualProgress: ['Saved so far', 'money'],
    accountIds: ['Accounts', 'accounts'],
  },
  bill: {
    name: ['Name', 'text'],
    expectedAmount: ['Amount', 'money'],
    frequency: ['How often', 'text'],
    nextDueDate: ['Next', 'date'],
    lastDate: ['Last', 'date'],
    status: ['State', 'text'],
    decision: ['Your decision', 'text'],
    categoryId: ['Category', 'category'],
    accountId: ['Account', 'account'],
  },
  pass: {
    name: ['Name', 'text'],
    merchant: ['Shop', 'text'],
    startingBalance: ['Starting balance', 'money'],
    entries: ['Spends', 'only'],
    code: ['Code', 'only'],
    sealedPin: ['PIN', 'only'],
    notes: ['Notes', 'only'],
    expiresOn: ['Expires', 'date'],
    archived: ['Archived', 'yes'],
  },
};

const SETTING_LABEL: Record<string, string> = {
  displayCurrencyMode: 'Display currency',
  primaryCurrency: 'First currency',
  secondaryCurrency: 'Second currency',
  aiEnabled: 'AI',
  aiProvider: 'AI service',
  aiChoices: 'AI model',
  look: 'Look',
  palette: 'Colours',
  colorScheme: 'Light or dark',
  hapticsEnabled: 'Vibrations',
  dashboardLayout: 'Home layout',
  moneyPolicies: 'How money counts',
  mcpWriteToolsEnabled: 'Connected apps can make changes',
  weekStartsOn: 'Week starts on',
  flexBudgeting: 'Flex budgeting',
  defaultRollover: 'New budgets roll over',
  planning: 'Retirement assumptions',
  savedViews: 'Saved views',
  homeCards: 'Cards on Home',
  dismissedInsights: 'Dismissed insights',
  lowBalances: 'Low balance reminders',
  plannedCosts: 'Planned costs',
  plannedIncome: 'Planned income',
  billingNotes: 'Notes on bills',
  debtTerms: 'Terms of cards and loans',
  debtPlan: 'Payoff plan',
  giftCardsInNetWorth: 'Gift cards in net worth',
  cardRewards: 'Card rewards',
  askAbout: 'What to ask about',
  sharing: 'Shared costs',
};

export type Names = Pick<Lookups, 'accountsById' | 'categoriesById' | 'transactionsById'> & {
  groupsById: ReadonlyMap<string, { name: string }>;
  tagsById: ReadonlyMap<string, { name: string }>;
};

const plainWord = (value: unknown) => {
  const text = String(value).replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The currency an amount is in: the entry's own, or the one it had when it was written down. */
function currencyOf({ item, kind, fields }: Change, names: Names): CurrencyCode | undefined {
  const [was, now] = fields.currency ?? [];
  const known = now ?? was;
  if (typeof known === 'string') return known;
  if (!item) return undefined;
  if (kind === 'transaction') return names.transactionsById.get(item)?.currency;
  return kind === 'account' ? names.accountsById.get(item)?.currency : undefined;
}

function say(shows: Shows, value: unknown, change: Change, names: Names): string | null {
  if (value === null || value === undefined || value === '') return null;
  const gone = 'one deleted since';
  switch (shows) {
    case 'money': {
      const currency = currencyOf(change, names);
      return currency ? formatMoney(Number(value), currency) : null;
    }
    case 'date':
      return formatShortDate(String(value), todayLocal());
    case 'yes':
      return value === true ? 'Yes' : 'No';
    case 'category':
      return names.categoriesById.get(String(value))?.name ?? gone;
    case 'group':
      return names.groupsById.get(String(value))?.name ?? gone;
    case 'account':
      return names.accountsById.get(String(value))?.name ?? gone;
    case 'transaction':
      return names.transactionsById.get(String(value))?.name ?? gone;
    case 'accounts':
    case 'tags': {
      const from = shows === 'tags' ? names.tagsById : names.accountsById;
      const all = Array.isArray(value) ? value.map((id) => from.get(String(id))?.name ?? gone) : [];
      return all.length > 0 ? all.join(', ') : null;
    }
    case 'kind':
      return kindLabel(value as never);
    default:
      return change.kind === 'transaction' || typeof value !== 'string' || /[A-Z ]/.test(value)
        ? String(value)
        : plainWord(value);
  }
}

export interface FieldLine {
  field: string;
  label: string;
  /** What it became, and what it was. Null: nothing. */
  now: string | null;
  was: string | null;
  /** Too long to show, or not to be shown: only that it changed. */
  only: boolean;
}

/** The fields of a change that say something to a person, in the order they are read. */
export function fieldLines(change: Change, names: Names): FieldLine[] {
  const { kind, fields, what } = change;
  if (kind === 'settings')
    return Object.entries(fields).map(([field, [was, now]]) => {
      const simple = [was, now].every((v) => v === null || typeof v !== 'object');
      const word = (v: unknown) =>
        v === null
          ? null
          : v === true || v === 1
            ? 'On'
            : v === false || v === 0
              ? 'Off'
              : plainWord(v);
      return {
        field,
        label: SETTING_LABEL[field] ?? field,
        only: !simple,
        now: simple ? word(now) : null,
        was: simple ? word(was) : null,
      };
    });
  const known = FIELDS[kind] ?? {};
  const lines = Object.entries(known).flatMap(([field, [label, shows]]) => {
    const values = fields[field];
    if (!values) return [];
    if (shows === 'only' || shows === 'there') {
      const there = (v: unknown) =>
        shows === 'only' ? null : v === null || v === undefined ? 'None' : 'Linked';
      return [
        { field, label, only: shows === 'only', now: there(values[1]), was: there(values[0]) },
      ];
    }
    const [was, now] = values.map((v) => say(shows, v, change, names));
    return [{ field, label, only: false, now: now ?? null, was: was ?? null }];
  });
  if (what === 'changed') return lines;
  // Of what came or went, the few things that tell it apart.
  const main = ['amount', 'date', 'categoryId', 'expectedAmount', 'targetAmount', 'balance'];
  return lines.filter((l) => main.includes(l.field) && (l.now ?? l.was) !== null);
}

/** "Category: Groceries, before Restaurants" */
export function lineText({ label, now, was, only }: FieldLine, what: Change['what']): string {
  if (only) return `${label} changed`;
  if (what !== 'changed') return `${label}: ${now ?? was}`;
  return `${label}: ${now ?? 'none'}, before ${was ?? 'none'}`;
}

export function timeText(at: string): string {
  const time = new Date(at);
  const hours = time.getHours();
  return `${hours % 12 || 12}:${String(time.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}

export interface ChangeGroup {
  /** The id of the newest change in it. */
  key: number;
  changes: Change[];
}

/** What one action did stands together. A run's own row comes first, then what it changed. */
export function grouped(changes: readonly Change[]): ChangeGroup[] {
  const groups: ChangeGroup[] = [];
  const byRequest = new Map<string, ChangeGroup>();
  for (const change of changes) {
    const same = change.request ? byRequest.get(change.request) : undefined;
    if (same) {
      same.changes.push(change);
      continue;
    }
    const group = { key: change.id, changes: [change] };
    groups.push(group);
    if (change.request) byRequest.set(change.request, group);
  }
  for (const g of groups)
    g.changes.sort((a, b) => Number(b.kind === 'run') - Number(a.kind === 'run') || a.id - b.id);
  return groups;
}
