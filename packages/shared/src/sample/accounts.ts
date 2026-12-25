import type { Account } from '../model/account';
import type { Connection } from '../model/connector';
import type { IsoDateTime, LocalDate } from '../model/common';
import { addDays, addMonths } from '../dates/dates';
import { nextDueDate } from '../planning/debts';

/**
 * Sample accounts. Institution names are invented and every number is made up;
 * the repo is public, so never put real account details here.
 */

type AccountSeed = Pick<Account, 'id' | 'name' | 'type' | 'currency' | 'balance'> &
  Partial<Account>;

const seeds: AccountSeed[] = [
  {
    id: 'acc_checking',
    name: 'Everyday Checking',
    institutionName: 'Lakeshore Bank',
    type: 'checking',
    currency: 'USD',
    balance: 842_017,
    mask: '4821',
    connectionId: 'conn_simplefin_lakeshore',
    externalId: 'ext_chk_1',
  },
  {
    id: 'acc_savings',
    name: 'High-Yield Savings',
    institutionName: 'Harbor Savings Bank',
    type: 'savings',
    subtype: 'hysa',
    currency: 'USD',
    balance: 2_431_055,
    mask: '7730',
    connectionId: 'conn_plaid_harbor',
    externalId: 'ext_sav_1',
    interestRate: '4.10',
  },
  {
    id: 'acc_card_cashback',
    name: 'Cashback Visa',
    institutionName: 'Lakeshore Bank',
    type: 'credit_card',
    currency: 'USD',
    balance: 128_433,
    creditLimit: 1_200_000,
    mask: '1180',
    connectionId: 'conn_simplefin_lakeshore',
    externalId: 'ext_cc_1',
  },
  {
    id: 'acc_card_travel',
    name: 'Travel Rewards Card',
    institutionName: 'Summit Card Services',
    type: 'credit_card',
    currency: 'USD',
    balance: 61_208,
    creditLimit: 1_500_000,
    mask: '6604',
    connectionId: 'conn_sophtron_summit',
    externalId: 'ext_cc_2',
  },
  {
    id: 'acc_cash_usd',
    name: 'Wallet (USD)',
    type: 'cash',
    currency: 'USD',
    balance: 14_600,
    isDefaultCash: true,
  },
  {
    id: 'acc_cash_inr',
    name: 'Wallet (INR)',
    type: 'cash',
    currency: 'INR',
    balance: 345_000,
    isDefaultCash: true,
  },
  {
    id: 'acc_nre',
    name: 'NRE Savings',
    institutionName: 'Coastal Bank India',
    type: 'savings',
    subtype: 'nre',
    currency: 'INR',
    balance: 184_231_540,
    mask: '2291',
    interestRate: '7.00',
  },
  {
    id: 'acc_nro',
    name: 'NRO Savings',
    institutionName: 'Coastal Bank India',
    type: 'savings',
    subtype: 'nro',
    currency: 'INR',
    balance: 41_288_012,
    mask: '2307',
    interestRate: '3.50',
  },
  {
    id: 'acc_brokerage',
    name: 'Individual Brokerage',
    institutionName: 'Northfield Investments',
    type: 'brokerage',
    subtype: 'taxable',
    currency: 'USD',
    balance: 0,
    mask: '9012',
    connectionId: 'conn_snaptrade_northfield',
    externalId: 'ext_brk_1',
  },
  {
    id: 'acc_401k',
    name: '401(k)',
    institutionName: 'Employer Retirement Plan',
    type: 'retirement',
    subtype: '401k',
    currency: 'USD',
    balance: 0,
    connectionId: 'conn_plaid_401k',
    externalId: 'ext_401k_1',
  },
  {
    id: 'acc_demat',
    name: 'Demat (NSE/BSE)',
    institutionName: 'Zerodha',
    type: 'brokerage',
    subtype: 'demat',
    currency: 'INR',
    balance: 0,
    connectionId: 'conn_kite',
    externalId: 'ext_demat_1',
  },
  {
    id: 'acc_crypto',
    name: 'Crypto',
    institutionName: 'Coinbase',
    type: 'crypto',
    currency: 'USD',
    balance: 0,
    connectionId: 'conn_coinbase',
    externalId: 'ext_crypto_1',
  },
  { id: 'acc_car', name: 'Car', type: 'vehicle', currency: 'USD', balance: 1_850_000 },
  {
    id: 'acc_auto_loan',
    name: 'Auto Loan',
    institutionName: 'Lakeshore Bank',
    type: 'loan',
    subtype: 'auto_loan',
    currency: 'USD',
    balance: 1_423_690,
    interestRate: '5.24',
  },
];

/** What the banks behind two of them say about the next payment. The travel card's says nothing. */
function sampleDebts(today: LocalDate): Record<string, Partial<Account>> {
  const due = nextDueDate(27, today);
  const statement = addDays(due, -25);
  return {
    acc_card_cashback: {
      interestRate: '24.99',
      nextPaymentDue: due,
      minimumPayment: 3_500,
      statementBalance: 98_215,
      // Before this month's is made, the bank still shows the one before.
      statementDate: statement <= today ? statement : addMonths(statement, -1),
    },
    acc_auto_loan: { nextPaymentDue: nextDueDate(10, today), minimumPayment: 45_218 },
  };
}

export function sampleAccounts(now: IsoDateTime, today: LocalDate): Account[] {
  const debts = sampleDebts(today);
  return seeds.map((s) => ({
    institutionName: null,
    subtype: null,
    balanceAsOf: now,
    availableBalance: null,
    creditLimit: null,
    mask: null,
    connectionId: null,
    externalId: null,
    includeInNetWorth: true,
    hidden: false,
    isDefaultCash: false,
    interestRate: null,
    openedOn: null,
    createdAt: now,
    updatedAt: now,
    ...s,
    ...debts[s.id],
  }));
}

export function sampleConnections(now: Date): Connection[] {
  const ago = (minutes: number): IsoDateTime =>
    new Date(now.getTime() - minutes * 60_000).toISOString();
  const base = {
    createdAt: ago(60 * 24 * 90),
    updatedAt: ago(12),
    syncCursor: null,
    lastError: null,
  };
  return [
    {
      ...base,
      id: 'conn_simplefin_lakeshore',
      connectorId: 'simplefin',
      institutionName: 'Lakeshore Bank',
      status: 'healthy',
      lastSyncAt: ago(12),
      lastSuccessfulSyncAt: ago(12),
      accountIds: ['acc_checking', 'acc_card_cashback'],
    },
    {
      ...base,
      id: 'conn_plaid_harbor',
      connectorId: 'plaid',
      institutionName: 'Harbor Savings Bank',
      status: 'healthy',
      lastSyncAt: ago(47),
      lastSuccessfulSyncAt: ago(47),
      accountIds: ['acc_savings'],
    },
    {
      ...base,
      id: 'conn_sophtron_summit',
      connectorId: 'sophtron',
      institutionName: 'Summit Card Services',
      status: 'needs_repair',
      lastSyncAt: ago(60 * 5),
      lastSuccessfulSyncAt: ago(60 * 30),
      lastError: 'The bank asked for a new one-time code. Tap Repair to sign in again.',
      accountIds: ['acc_card_travel'],
    },
    {
      ...base,
      id: 'conn_snaptrade_northfield',
      connectorId: 'snaptrade',
      institutionName: 'Northfield Investments',
      status: 'healthy',
      lastSyncAt: ago(95),
      lastSuccessfulSyncAt: ago(95),
      accountIds: ['acc_brokerage'],
    },
    {
      ...base,
      id: 'conn_plaid_401k',
      connectorId: 'plaid',
      institutionName: 'Employer Retirement Plan',
      status: 'healthy',
      lastSyncAt: ago(180),
      lastSuccessfulSyncAt: ago(180),
      accountIds: ['acc_401k'],
    },
    {
      ...base,
      id: 'conn_kite',
      connectorId: 'zerodha_kite',
      institutionName: 'Zerodha',
      // Zerodha's access token ends every morning, so a sample repair that is a normal day.
      status: 'needs_repair',
      lastSyncAt: ago(60 * 3),
      lastSuccessfulSyncAt: ago(60 * 9),
      lastError: 'Zerodha: login expired. Repair the connection to continue.',
      accountIds: ['acc_demat'],
    },
    {
      ...base,
      id: 'conn_coinbase',
      connectorId: 'coinbase',
      institutionName: 'Coinbase',
      status: 'healthy',
      lastSyncAt: ago(30),
      lastSuccessfulSyncAt: ago(30),
      accountIds: ['acc_crypto'],
    },
  ];
}

/** Free slots used so far. Plaid counts a login that was later deleted (lifetime cap). */
export const SAMPLE_CONNECTOR_SLOTS_USED: Record<string, number> = {
  simplefin: 1,
  plaid: 3,
  sophtron: 1,
  snaptrade: 1,
  zerodha_kite: 1,
  coinbase: 1,
};
