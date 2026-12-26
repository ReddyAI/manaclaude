/**
 * @manaclaude/shared: the one data model used by the app, the backend and the
 * connectors. Change it only with small, additive edits (see CLAUDE.md).
 *
 * Sample data lives in "@manaclaude/shared/sample" so production bundles can
 * leave it out.
 */
export * from './model';
export * from './money/currencies';
export * from './money/money';
export * from './money/format';
export * from './money/decimal';
export * from './dates/dates';
export * from './fx/convert';
export * from './fx/providers';
export * from './policy/treatment';
export * from './policy/cashBack';
export * from './policy/moneyBack';
export * from './policy/review';
export * from './policy/summary';
export * from './policy/split';
export * from './policy/rules';
export * from './sharing/divide';
export * from './sharing/ledger';
export * from './sharing/auto';
export * from './sharing/choices';
export * from './investments/lots';
export * from './import';
export * from './api';
export * from './ai/assistant';
export * from './ai/names';
export * from './orders/match';
export * from './investments/gains';
export * from './investments/day';
export * from './planning/budgets';
export * from './planning/fire';
export * from './planning/recap';
export * from './planning/recurring';
export * from './planning/bills';
export * from './planning/plan';
export * from './planning/debts';
export * from './planning/gift-cards';
