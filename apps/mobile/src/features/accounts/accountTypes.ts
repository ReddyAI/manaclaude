import type { AccountType, ColorSlot } from '@manaclaude/shared';

/** How each kind of account is grouped, named and coloured, on every screen that lists them. */

export const ACCOUNT_GROUPS: { title: string; types: AccountType[] }[] = [
  { title: 'Checking and savings', types: ['checking', 'savings'] },
  { title: 'Cash', types: ['cash'] },
  { title: 'Credit cards', types: ['credit_card'] },
  { title: 'Investments', types: ['brokerage', 'retirement'] },
  { title: 'Crypto', types: ['crypto'] },
  { title: 'Property and vehicles', types: ['property', 'vehicle', 'other_asset'] },
  { title: 'Loans', types: ['loan', 'mortgage', 'other_liability'] },
];

export const ACCOUNT_COLOR: Record<AccountType, ColorSlot> = {
  checking: 'c1',
  savings: 'c5',
  credit_card: 'c11',
  cash: 'c10',
  brokerage: 'c3',
  retirement: 'c4',
  crypto: 'c2',
  loan: 'c6',
  mortgage: 'c6',
  property: 'c7',
  vehicle: 'c9',
  other_asset: 'c12',
  other_liability: 'c8',
};

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  credit_card: 'Credit cards',
  cash: 'Cash',
  brokerage: 'Brokerage',
  retirement: 'Retirement',
  crypto: 'Crypto',
  loan: 'Loans',
  mortgage: 'Mortgage',
  property: 'Property',
  vehicle: 'Vehicles',
  other_asset: 'Other assets',
  other_liability: 'Other liabilities',
};
