import { SETTING_IDS, settingOf } from '../settings/find/settingsIndex';
import { SETTINGS_PAGES, settingsPath, type SettingsPage } from '../../navigation/settingsPages';

/** The pages the assistant can open by name, and what each one is for. */

export interface Place {
  id: string;
  /** How you would call it, for "open ...". The first one is its title. */
  names: readonly string[];
  /** What is there, for the AI to choose by. */
  about: string;
  path: string;
  /** The testID of a button that leads there when it is on the page in front. */
  via?: string;
  /** The testID of the button that opens it, for a form on top of the page at `path`. */
  press?: string;
}

const page = (
  id: string,
  path: string,
  names: readonly string[],
  about: string,
  more: Partial<Place> = {},
): Place => ({ id, path, names, about, ...more });

const setting = (
  id: SettingsPage,
  names: readonly string[],
  about: string,
  title: string = SETTINGS_PAGES[id],
): Place =>
  page(`settings-${id}`, settingsPath(id), [title, ...names], about, { via: `settings-${id}` });

export const PLACES: readonly Place[] = [
  page('home', '/', ['Home', 'dashboard'], 'what is left to spend, bills due, alerts', {
    via: 'tab-index',
  }),
  page(
    'cash',
    '/transactions',
    ['Add cash', 'cash form'],
    'the form that adds cash spent or received by hand',
    { press: 'cash-quick-add' },
  ),
  page(
    'transactions',
    '/transactions',
    ['Transactions', 'purchases', 'spending list'],
    'every transaction, with search, filters and changes to many at once; a purchase opens with money back expected, sharing and splitting',
    { via: 'tab-transactions' },
  ),
  page(
    'review',
    '/transactions/review',
    ['Review', 'transactions to review'],
    'transactions the app has a question about, and what to answer',
  ),
  page(
    'transfers',
    '/transactions/transfers',
    ['Possible transfers', 'transfers'],
    'pairs that may be money moved between own accounts',
  ),
  page(
    'receipts',
    '/transactions/receipts',
    ['Receipts to attach', 'receipts'],
    'scanned receipts without a transaction',
  ),
  page(
    'orders',
    '/orders',
    ['Orders', 'Amazon orders', 'Target orders', 'online orders'],
    'Amazon and Target orders, the charges they belong to, splitting a charge by item',
    { via: 'open-orders' },
  ),
  page(
    'orders-extension',
    '/orders/extension',
    ['Chrome extension', 'orders extension'],
    'how to set up the Chrome extension that reads Amazon and Target orders',
    { via: 'orders-extension' },
  ),
  page(
    'shared',
    '/shared',
    ['Shared costs', 'roommates', 'who owes what'],
    'people who share costs, who owes what, what is always shared',
    { via: 'link-shared' },
  ),
  page(
    'budgets',
    '/budgets',
    ['Budgets', 'budget', 'spending plan'],
    'a budget for each category; its second view, Spending plan, has the income and savings of a month and planned one-off costs, each with a plus or a row to change it',
    { via: 'tab-budgets' },
  ),
  page(
    'recurring',
    '/recurring',
    ['Recurring', 'bills', 'subscriptions'],
    'bills, subscriptions and income that repeat; each opens a page of its own to change, pause or cancel it; the plus adds one',
    { via: 'tab-recurring' },
  ),
  page(
    'accounts',
    '/accounts',
    ['Accounts', 'balances'],
    "accounts and balances; the plus connects or adds one, and a credit card's page has its cash back rates",
    { via: 'tab-accounts' },
  ),
  page('networth', '/networth', ['Net worth'], 'what is owned and owed, over time', {
    via: 'tab-networth',
  }),
  page(
    'investments',
    '/networth/investments',
    ['Investments', 'holdings', 'stocks', 'portfolio'],
    'holdings, their gains and what they did today; each opens a page with its price, tax lots and trades',
    { via: 'link-networth/investments' },
  ),
  page(
    'trades',
    '/networth/investments/activity',
    ['Trades and dividends', 'trades', 'dividends'],
    'every buy, sale and dividend, month by month',
    { via: 'invest-activity-all' },
  ),
  page(
    'debts',
    '/networth/debts',
    ['Cards and loans', 'debts', 'payoff plan', 'due dates'],
    'what is owed on cards and loans, when all of it is paid off, and how much extra goes there each month; each row opens a form for its due day, smallest payment and interest',
    { via: 'open-debts' },
  ),
  page(
    'planning',
    '/planning',
    ['Planning', 'goals', 'retirement', 'retirement assumptions'],
    'savings goals and the retirement plan, with its return, inflation and savings',
    { via: 'link-planning' },
  ),
  page(
    'reports',
    '/reports',
    ['Cash flow', 'reports'],
    'income and spending by month, category, shop, account and tag',
    { via: 'link-reports' },
  ),
  page('month', '/recaps/month', ['Month in review'], 'how a month went'),
  page('week', '/recaps/weekly', ['Weekly recap'], 'how a week went'),
  page('year', '/recaps/year', ['Year in review'], 'how a year went'),
  page(
    'insights',
    '/insights',
    ['Insights', 'low balance reminder'],
    'what is worth knowing today, and from which balance down an account counts as low',
  ),
  page('alerts', '/alerts', ['Alerts', 'notifications'], 'double charges, price rises and others'),
  page(
    'passes',
    '/passes',
    ['Gift cards and passes', 'gift cards', 'passes', 'coupons'],
    'gift cards, coupons, memberships and their codes, and whether gift cards count in net worth',
  ),
  page('categories', '/categories', ['Categories'], 'categories, their groups, and tags'),
  page(
    'rules',
    '/rules',
    ['Rules'],
    'rules that sort transactions by themselves; the plus adds one',
  ),
  page(
    'import',
    '/import',
    ['Import a statement', 'import', 'Venmo statement'],
    'reads a statement from a bank, Venmo or Monefy',
  ),
  page('statements', '/vault', ['Stored statements', 'statements'], 'statement files kept'),
  page('connect', '/link', ['Add account', 'connect a bank'], 'banks and brokers to connect'),
  page(
    'history',
    '/history',
    ['History sources', 'Monefy'],
    'which entries come from Monefy and which from the bank, with a cutoff date',
  ),
  page(
    'bank-reviews',
    '/history/reviews',
    ['Bank reviews'],
    'bank transactions that look like a Monefy entry that is there already',
  ),
  page(
    'assistants',
    '/assistants',
    ['Connect an assistant'],
    'a client ID and secret for an assistant that asks for one',
  ),
  page(
    'status',
    '/status',
    ['Status and updates', 'status', 'updates', 'version', 'problems', 'crash reports', 'backups'],
    'versions and new builds, the last backup, problems, crashes and errors, night jobs, scrolling',
  ),
  page(
    'activity',
    '/activity',
    ['Activity', 'record of changes', 'what changed', 'change history'],
    'who changed what, and what it was before: you, the assistant, syncs, night jobs, imports',
  ),
  page('ask', '/ask', ['Ask AI', 'questions'], 'answers questions about spending in words'),
  page('settings', '/settings', ['Settings'], 'every setting', { via: 'tab-settings' }),
  setting(
    'appearance',
    ['look', 'dark mode', 'theme', 'colours', 'colors'],
    'look, colours, light or dark, vibrations',
  ),
  setting(
    'display',
    ['currency', 'exchange rates', 'exchange rate', 'rates'],
    'currency shown, the exchange rate used, and what Home shows',
  ),
  // The tab is called Budgets too, and that is what the word alone means.
  setting('budgets', [], 'flex groups, rollover', 'Budget settings'),
  setting('money', ['money rules'], 'what stays out of spending'),
  setting(
    'review',
    ['review settings'],
    'whether new transactions wait to be looked at: only unclear ones, all or none',
  ),
  setting(
    'lock',
    ['app lock'],
    'the PIN and the fingerprint that open the app; only they can change it',
  ),
  setting(
    'two-step',
    ['two-factor', '2FA', 'devices', 'backup codes'],
    'codes from an authenticator app, and the phones and browsers that are connected; only they can change it',
  ),
  setting(
    'ai',
    ['AI settings', 'AI assistants'],
    'which AI answers, its key and model, and the address for Claude and other assistants; only they can change it',
  ),
  setting('backend', ['server'], "the backend's address and its token; only they can change it"),
  setting(
    'export',
    ['export', 'download my data', 'backup'],
    'saves all transactions as a spreadsheet, or everything in one file',
  ),
];

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const placeById = (id: string): Place | undefined => PLACES.find((p) => p.id === id);

/** The page called this, whatever small words are around it: "my budgets page". */
export function placeNamed(text: string): Place | undefined {
  const wanted = plain(text).replace(/^(?:the |my |up |to )+| (?:page|screen|tab|section)$/g, '');
  const place = PLACES.find((p) => p.names.some((n) => plain(n) === wanted));
  if (place) return place;
  // One setting, by its own name: the page it is on.
  const id = SETTING_IDS.find((s) => plain(settingOf(s).name) === wanted);
  return id && placeById(`settings-${settingOf(id).page}`);
}
