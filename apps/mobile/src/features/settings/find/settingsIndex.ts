import type { SettingsPage } from '../../../navigation/settingsPages';

/**
 * Every single setting: what it is called, its help line, its page and other
 * words for it. The search in Settings looks through it, the rows on the pages
 * take their words from it, and the assistant opens a page by it. A test fails
 * when a control in Settings has no place in it.
 */

export interface Setting {
  page: SettingsPage;
  name: string;
  /** The help line. A row whose line changes says its own. */
  help?: string;
  /** Other words for it. Those everybody mixes up are in WORDS (search.ts). */
  also?: readonly string[];
  /** The setting it depends on. That one is shown while this one isn't there. */
  under?: SettingId;
}

/** Keeps the ids, so that a row can only name a setting there is. */
const settings = <Id extends string>(
  all: Record<Id, Omit<Setting, 'under'> & { under?: NoInfer<Id> }>,
) => all;

export const SETTINGS = settings({
  look: {
    page: 'appearance',
    name: 'Look',
    help: 'Midnight, Warm or Compact',
    also: ['style', 'design', 'skin'],
  },
  palette: {
    page: 'appearance',
    name: 'Colours',
    also: ['graphite', 'teal', 'accent'],
    under: 'look',
  },
  scheme: { page: 'appearance', name: 'Light or dark', also: ['mode', 'black', 'white'] },
  vibrations: {
    page: 'appearance',
    name: 'Vibrations',
    help: 'When you tap, save, flip a switch or slide over a chart',
  },
  vibrationKind: {
    page: 'appearance',
    name: 'How it vibrates',
    also: ['strength', 'strong', 'soft', 'feel'],
    under: 'vibrations',
  },
  currency: {
    page: 'display',
    name: 'Display currency',
    help: "USD, INR, both, or each account's own",
    also: ['money', 'convert'],
  },
  rate: {
    page: 'display',
    name: 'Exchange rate',
    help: 'What a dollar is in rupees now, and Refresh',
    also: ['fx', 'convert', 'update'],
    under: 'currency',
  },
  homeLayout: {
    page: 'display',
    name: 'Layout of Home',
    help: 'Widgets led by what is left to spend, or one safe-to-spend number',
    also: ['dashboard'],
  },
  homeCards: {
    page: 'display',
    name: 'Cards on Home',
    also: ['dashboard', 'widgets', 'order', 'hide', 'show'],
  },
  homeGoals: {
    page: 'display',
    name: 'What you want help with',
    also: ['survey', 'questions', 'dashboard'],
  },
  flex: {
    page: 'budgets',
    name: 'Flex budgeting',
    help: 'One number to watch: what is left of your flexible money, with fixed and non-monthly costs apart',
    also: ['groups'],
  },
  rollover: {
    page: 'budgets',
    name: 'Roll over by default',
    help: 'New budget lines carry what is left into next month',
    also: ['rollover', 'carry over'],
  },
  transfers: {
    page: 'money',
    name: 'Count transfers as spending',
    help: 'Moves between your own accounts',
  },
  cardPayments: {
    page: 'money',
    name: 'Count card payments as spending',
    help: 'The card purchases already count',
    also: ['credit card', 'double'],
  },
  investing: {
    page: 'money',
    name: 'Count investing as spending',
    help: 'Money into brokerage and retirement accounts',
    also: ['investments', 'stocks', '401k'],
  },
  loanPrincipal: {
    page: 'money',
    name: 'Count loan principal as spending',
    help: 'Interest always counts',
    also: ['mortgage', 'debt'],
  },
  refunds: {
    page: 'money',
    name: 'Refunds reduce their category',
    help: 'Off: refunds count as income instead',
    also: ['returns', 'money back'],
  },
  cashBack: {
    page: 'money',
    name: 'Take cash back off spending',
    help: "A purchase then counts for less by the rates on its card's page. Off: cash back is only shown",
    also: ['cashback', 'rewards', 'points'],
  },
  belowZero: {
    page: 'money',
    name: 'Allow a category to go below zero',
    help: "A refund bigger than this month's spending shows as a credit",
    also: ['negative', 'minus'],
  },
  pending: { page: 'money', name: 'Include pending transactions', also: ['posted', 'settled'] },
  moneyDefaults: {
    page: 'money',
    name: 'Back to the defaults',
    help: 'Transfers, card payments, investing and loan principal stay out; refunds reduce their category',
    also: ['reset', 'original'],
    under: 'transfers',
  },
  askAbout: {
    page: 'review',
    name: 'What to ask me about',
    help: "What's unclear, everything new, or nothing",
    also: ['review', 'questions', 'check', 'unclear', 'approve'],
  },
  filed: {
    page: 'review',
    name: 'What the app filed by itself',
    help: 'It counts like everything else. Look it through any time.',
    also: ['automatic', 'categorized', 'reviewed'],
  },
  exportTransactions: {
    page: 'export',
    name: 'Transactions as a spreadsheet',
    also: ['csv', 'excel', 'file', 'sheet'],
  },
  exportAll: {
    page: 'export',
    name: 'Everything in one file',
    help: 'Every part of your data in one ZIP',
    also: ['zip', 'all data', 'copy'],
  },
  lock: {
    page: 'lock',
    name: 'Lock Passbook',
    help: 'Asks for your fingerprint or a PIN when it opens',
    also: ['security', 'protect', 'privacy'],
  },
  finger: { page: 'lock', name: 'Fingerprint', also: ['finger', 'biometric'], under: 'lock' },
  lockAfter: {
    page: 'lock',
    name: 'Ask again',
    help: 'Once you were out of Passbook for this long. A photo, a file or a sign-in that Passbook opens gives you 5 minutes.',
    also: ['timeout', 'minutes', 'auto lock', 'lock after'],
    under: 'lock',
  },
  lockPin: { page: 'lock', name: 'Change the PIN', also: ['code', 'new'], under: 'lock' },
  twoStep: {
    page: 'two-step',
    name: 'Two-step sign-in',
    help: 'A new phone or browser needs a code from your authenticator app',
    also: ['2fa', 'mfa', 'authenticator', 'verification', 'code', 'totp', 'security', 'two-factor'],
  },
  devices: {
    page: 'two-step',
    name: 'Devices',
    help: 'The phones and browsers that are connected, and Sign out',
    also: ['phones', 'browsers', 'sessions', 'log out', 'lost phone'],
    under: 'twoStep',
  },
  backupCodes: {
    page: 'two-step',
    name: 'Backup codes',
    help: "They get you in when your authenticator app isn't there",
    also: ['recovery codes', '2fa', 'lost phone'],
    under: 'twoStep',
  },
  ai: {
    page: 'ai',
    name: 'AI features',
    help: 'One switch for every AI call: what you ask, categorizing, receipts, statements, recaps',
    also: ['turn off', 'disable', 'privacy'],
  },
  askAi: {
    page: 'ai',
    name: 'Ask AI',
    help: "Ask about your money and see today's AI use",
    also: ['question', 'chat'],
    under: 'ai',
  },
  aiJobs: {
    page: 'ai',
    name: 'Run AI jobs now',
    help: 'Categorizing, merchant names, bills, alerts and recaps, without waiting for tonight',
    also: ['categorize', 'night'],
    under: 'ai',
  },
  aiService: {
    page: 'ai',
    name: 'Which AI',
    help: 'Cloudflare, Claude, ChatGPT, Gemini or another service',
    also: ['provider', 'openai', 'anthropic', 'google', 'llama', 'cloudflare'],
    under: 'ai',
  },
  aiPaidBy: {
    page: 'ai',
    name: 'Paid by',
    help: 'Your ChatGPT subscription, within its limits, or an API key that OpenAI bills by use',
    also: ['plan', 'plus'],
    under: 'aiService',
  },
  aiAccess: {
    page: 'ai',
    name: 'AI key or plan',
    help: 'The key or the plan the AI answers with',
    also: ['api key', 'subscription', 'link', 'address'],
    under: 'aiService',
  },
  aiModel: { page: 'ai', name: 'AI model', also: ['version'], under: 'aiService' },
  aiThinking: {
    page: 'ai',
    name: 'Thinking',
    help: 'How hard the AI thinks before it answers',
    also: ['effort', 'reasoning'],
    under: 'aiService',
  },
  aiTry: {
    page: 'ai',
    name: 'Try the AI',
    help: 'How fast it is, whether it answers and whether it can press buttons',
    also: ['test'],
    under: 'aiService',
  },
  claudePlan: {
    page: 'ai',
    name: 'Your Claude plan',
    help: "Anthropic doesn't let other apps use a Claude plan, so answers in Passbook need a key. In Claude itself the plan does pay: connect Passbook to it under AI assistants, then use Ask Claude.",
    also: ['pro', 'max', 'subscription'],
    under: 'aiService',
  },
  mcpAddress: {
    page: 'ai',
    name: 'Address for AI assistants',
    help: "Paste this into the assistant's custom connector. It signs in with your owner password. Connected to Claude, it answers on your Claude plan, and Ask Claude opens it from here.",
    also: ['mcp', 'server', 'connector', 'perplexity'],
    under: 'ai',
  },
  mcpClient: {
    page: 'ai',
    name: 'Connect an assistant',
    help: 'Make a client ID and secret for an assistant that asks for one',
    also: ['mcp', 'perplexity', 'client'],
    under: 'ai',
  },
  mcpWrite: {
    page: 'ai',
    name: 'Let them make changes',
    help: 'Share and split costs, categorize, add cash, and set budgets, bills, goals and rules. They can always read, and can never delete a transaction, bill or goal. Your assistant asks before each change.',
    also: ['mcp', 'write', 'allow', 'permission'],
    under: 'ai',
  },
  backend: {
    page: 'backend',
    name: 'Backend address and token',
    help: 'Where your data is, and the key that opens it',
    also: ['server', 'worker', 'connect', 'api', 'reload', 'sync', 'forget', 'sign out'],
  },
});

export type SettingId = keyof typeof SETTINGS;
export const SETTING_IDS = Object.keys(SETTINGS) as SettingId[];
export const settingOf = (id: SettingId): Setting => SETTINGS[id];
