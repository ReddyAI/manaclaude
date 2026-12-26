import type { CurrencyCode, Id, LocalDate, MinorUnits, Money, YearMonth } from './common';
import type { CardRewards } from './moneyBack';
import type { Sharing } from './sharing';
import type { SavedView } from './view';

/** Header currency chip: USD only, INR only, both, or each account's own currency. */
export type DisplayCurrencyMode = 'USD' | 'INR' | 'BOTH' | 'NATIVE';

export const DISPLAY_CURRENCY_MODES: readonly DisplayCurrencyMode[] = [
  'USD',
  'INR',
  'BOTH',
  'NATIVE',
];

/** Never a free tier whose terms allow training on or human review of inputs. */
export const AI_PROVIDERS = [
  'workers_ai',
  'anthropic',
  'openai',
  /** ChatGPT too, paid by the owner's own plan in place of a key. */
  'chatgpt_plan',
  'gemini_paid',
  'openai_compatible',
] as const;

export type AiProvider = (typeof AI_PROVIDERS)[number];

/** How hard a model thinks before it answers, from least to most. More takes longer and costs more. */
export const THINKING_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** Used for what you ask when no level is picked. */
export const USUAL_THINKING: ThinkingLevel = 'medium';

/** The longest one answer is waited for at each level. */
export const THINKING_WAIT_MS: Record<ThinkingLevel, number> = {
  low: 90_000,
  medium: 90_000,
  high: 180_000,
  xhigh: 300_000,
  max: 600_000,
};

/** What you picked for one AI service. What is missing is picked for you. */
export interface AiChoice {
  /** The model's id, as its service spells it. */
  model?: string;
  thinking?: ThinkingLevel;
}

export type Look = 'midnight' | 'warm' | 'compact';

export const LOOKS: readonly Look[] = ['midnight', 'warm', 'compact'];

/** The colours the Midnight look comes in. Warm and Compact have their own. */
export const PALETTES = ['graphite', 'black', 'gold', 'teal', 'lime', 'navy'] as const;

export type Palette = (typeof PALETTES)[number];

export type ColorSchemePreference = 'system' | 'light' | 'dark';

export type DashboardLayout = 'widgets' | 'safe_to_spend';

/**
 * How each kind of transaction counts in spending and income. Defaults come
 * from the project brief; Sankar can change them in Settings later.
 */
export interface MoneyPolicies {
  /** Transfers between your own accounts. */
  transfers: 'exclude' | 'count';
  /** Credit card payments (the card purchases already count). */
  cardPayments: 'exclude' | 'count';
  /** Money moved into brokerage and retirement accounts. */
  investmentContributions: 'exclude' | 'count';
  /** Loan principal. Interest is a separate split line and always counts as spending. */
  loanPrincipal: 'exclude' | 'count';
  /**
   * Refunds (money coming back into an expense category).
   * reduce_category: subtract from that category's spending in the month the refund posts.
   * count_as_income: report as income instead.
   */
  refunds: 'reduce_category' | 'count_as_income';
  /** 'none' lets a category show a net credit; 'zero' floors category spending at 0. */
  categoryFloor: 'none' | 'zero';
  /** Pending transactions count in spending until they post. */
  pendingTransactions: 'include' | 'exclude';
  /**
   * Cash back a card will pay for a purchase, worked out from the rates on the
   * card's page. leave_out: only shown. reduce_category: comes off the
   * purchase at once, though the card may count it in another way.
   */
  cashBack?: 'leave_out' | 'reduce_category';
}

export const DEFAULT_MONEY_POLICIES: MoneyPolicies = {
  transfers: 'exclude',
  cardPayments: 'exclude',
  investmentContributions: 'exclude',
  loanPrincipal: 'exclude',
  refunds: 'reduce_category',
  categoryFloor: 'none',
  pendingTransactions: 'include',
  cashBack: 'leave_out',
};

/** Retirement / FIRE assumptions (Planning screen). Money is in `currency` minor units. */
export interface PlanningAssumptions {
  currency: CurrencyCode;
  currentAge: number;
  retirementAge: number;
  /** Nominal yearly return as a fraction (0.07 = 7%). */
  annualReturn: number;
  /** Yearly inflation as a fraction. */
  inflation: number;
  /** Saved each month until retirement. */
  monthlyContribution: MinorUnits;
  /** Yearly spending you want in retirement, in today's money. */
  annualExpenses: MinorUnits;
  /** Safe withdrawal rate (0.04 = 4%). */
  withdrawalRate: number;
}

export const DEFAULT_PLANNING: PlanningAssumptions = {
  currency: 'USD',
  currentAge: 34,
  retirementAge: 55,
  annualReturn: 0.07,
  inflation: 0.03,
  monthlyContribution: 250_000,
  annualExpenses: 6_000_000,
  withdrawalRate: 0.04,
};

/**
 * An answer to the first-run survey, "What do you want Passbook to help
 * with?". The answers order the dashboard's cards.
 */
export type DashboardGoal =
  'track_spending' | 'budget' | 'bills' | 'net_worth' | 'save_goals' | 'pay_debt';

/** How the Recurring screen shows bills and subscriptions: rows, or a grid of small cards. */
export type RecurringView = 'list' | 'grid';

/** Home's cards as you arranged them. Cards named in neither list keep their usual place. */
export interface HomeCards {
  /** Card ids from top to bottom. */
  order: string[];
  hidden: string[];
}

/**
 * One cost you know is coming and that no bill covers: a flight, car
 * insurance, a birthday present. The spending plan sets it aside in its month.
 */
export interface PlannedCost {
  id: Id;
  name: string;
  /** Positive amount. */
  amount: MinorUnits;
  currency: CurrencyCode;
  /** The day you expect to pay it. */
  date: LocalDate;
  /** Paid already, so it is no longer set aside: the purchase itself counts now. */
  paid?: boolean;
}

/** Who takes the money for a subscription, which is where you cancel it. */
export const BILLED_BY = [
  'company',
  'apple',
  'google_play',
  'amazon',
  'paypal',
  'phone_company',
] as const;

export type BilledBy = (typeof BILLED_BY)[number];

/** What you noted about one bill or subscription. */
export interface BillingNote {
  billedBy?: BilledBy;
  /** The page where the plan is changed or cancelled. */
  link?: string;
  note?: string;
  /** The day a free trial or a yearly plan ends, so there is time to cancel. */
  endsOn?: LocalDate;
}

/** When a card or loan has to be paid, the least it takes and what it costs. These win over the bank's. */
export interface DebtTerms {
  /** Day of the month, 1 to 31. The last day stands in for one the month doesn't have. */
  dueDay?: number;
  /** Smallest payment, in the account's currency. */
  minimum?: MinorUnits;
  /** Yearly interest in percent ("24.99"). */
  interestRate?: string;
  /** A card whose whole statement is paid every month, so its interest never counts. */
  paidInFull?: boolean;
  /** Paid by itself, so there is nothing to be reminded of unless no payment shows up. */
  autopay?: boolean;
}

/** What gets the money paid on top first: the dearest debt or the smallest one. */
export type DebtOrder = 'rate' | 'balance';

/** How you mean to pay off cards and loans. */
export interface DebtPlan {
  /** Paid each month on top of the minimums. */
  extra: Money;
  order: DebtOrder;
}

export interface Settings {
  displayCurrencyMode: DisplayCurrencyMode;
  /** The large currency in BOTH mode. */
  primaryCurrency: CurrencyCode;
  /** The small currency underneath in BOTH mode. */
  secondaryCurrency: CurrencyCode;
  /** One switch that stops every AI call. */
  aiEnabled: boolean;
  aiProvider: AiProvider;
  /** The model of each AI service and how hard it thinks, kept when you switch services. */
  aiChoices?: Partial<Record<AiProvider, AiChoice>>;
  look: Look;
  /** Missing means the first of PALETTES. */
  palette?: Palette;
  colorScheme: ColorSchemePreference;
  hapticsEnabled: boolean;
  dashboardLayout: DashboardLayout;
  moneyPolicies: MoneyPolicies;
  /** MCP write tools stay off until turned on here. */
  mcpWriteToolsEnabled: boolean;
  /** 0 = Sunday, 1 = Monday. */
  weekStartsOn: 0 | 1;
  /** Flex budgeting: group budgets as fixed, flexible and non-monthly. Off by default. */
  flexBudgeting?: boolean;
  /** New budget lines start with rollover on. */
  defaultRollover?: boolean;
  /** Retirement / FIRE assumptions. Missing means DEFAULT_PLANNING. */
  planning?: PlanningAssumptions;
  /** The first-run survey was answered or skipped on this device. Missing means not yet. */
  welcomeSurveyDone?: boolean;
  /** The survey's answers in the order picked. Missing or empty keeps the usual card order. */
  dashboardGoals?: DashboardGoal[];
  /** Budget groups folded shut on this device (group ids, `flex:` + type in Flex mode). */
  collapsedBudgetGroups?: string[];
  /** Recurring screen as a list or a grid on this device. Missing means list. */
  recurringView?: RecurringView;
  /** Named filters kept above the Transactions list. */
  savedViews?: SavedView[];
  /** Missing means the usual cards in their usual order. */
  homeCards?: HomeCards;
  /** Insights put away, by id. */
  dismissedInsights?: string[];
  /** Say so when an account holds less than this, by account id, in the account's currency. */
  lowBalances?: Record<Id, MinorUnits>;
  plannedCosts?: PlannedCost[];
  /** Income to plan a month with, in place of what the recurring income adds up to. */
  plannedIncome?: Record<YearMonth, Money>;
  /** By recurring item id. */
  billingNotes?: Record<Id, BillingNote>;
  /** By account id. */
  debtTerms?: Record<Id, DebtTerms>;
  debtPlan?: DebtPlan;
  /** What each card gives back, by account id. */
  cardRewards?: Record<Id, CardRewards>;
  /** Add what is left on gift cards to net worth. Off by default. */
  giftCardsInNetWorth?: boolean;
  /** Costs shared with other people: what is always shared, and who pays under which name. */
  sharing?: Sharing;
  /** Which new entries wait to be looked at. 'unclear' when it isn't set. */
  askAbout?: AskAbout;
}

/** What the app asks you about: only what it isn't sure of, everything new, or nothing. */
export const ASK_ABOUT = ['unclear', 'everything', 'nothing'] as const;

export type AskAbout = (typeof ASK_ABOUT)[number];

/** How much of each the Worker stores, so one setting never grows without end. */
export const SETTINGS_LIMITS = {
  savedViews: 50,
  dismissedInsights: 500,
  plannedCosts: 200,
  perItem: 500,
  /** Rates of one card. */
  cardRates: 50,
  sharingRules: 100,
  sharingWaiting: 100,
  sharingLeftAlone: 500,
  /** People in one shared purchase, and names one person pays under. */
  sharingPeople: 20,
} as const;

export const DEFAULT_SETTINGS: Settings = {
  displayCurrencyMode: 'USD',
  primaryCurrency: 'USD',
  secondaryCurrency: 'INR',
  aiEnabled: true,
  aiProvider: 'workers_ai',
  look: 'midnight',
  colorScheme: 'system',
  hapticsEnabled: true,
  dashboardLayout: 'widgets',
  moneyPolicies: DEFAULT_MONEY_POLICIES,
  mcpWriteToolsEnabled: false,
  weekStartsOn: 0,
};
