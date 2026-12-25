import type {
  ConnectorContext,
  CurrencyCode,
  DecimalString,
  ExchangeCode,
  IsoDateTime,
  LocalDate,
} from '@manaclaude/shared';

/** What to look up. `exchange` NSE or BSE selects an Indian listing. */
export interface SymbolRef {
  symbol: string;
  exchange?: ExchangeCode | null;
  /** Crypto pairs: "BTC" with kind crypto means BTC against `currency`. */
  kind?: 'equity' | 'crypto';
  /** Expected quote currency; used where the provider does not say. */
  currency?: CurrencyCode;
}

export interface Quote {
  symbol: string;
  exchange: ExchangeCode | null;
  price: DecimalString;
  currency: CurrencyCode;
  asOf: IsoDateTime;
  /** Provider id that answered. */
  source: string;
}

/** One trading day's last price, in today's units and without taking dividends out of it. */
export interface DailyClose {
  symbol: string;
  date: LocalDate;
  close: DecimalString;
  currency: CurrencyCode;
}

/** A provider cannot price this symbol or exchange (Tiingo has no Indian listings). The fallback moves on. */
export class UnsupportedSymbolError extends Error {
  constructor(provider: string, ref: SymbolRef) {
    super(`${provider} does not cover ${ref.symbol}${ref.exchange ? ` on ${ref.exchange}` : ''}`);
    this.name = 'UnsupportedSymbolError';
  }
}

/** The provider knows the symbol exchange but has no data for it. */
export class SymbolNotFoundError extends Error {
  constructor(provider: string, ref: SymbolRef) {
    super(`${provider} has no data for ${ref.symbol}`);
    this.name = 'SymbolNotFoundError';
  }
}

export interface MarketDataProvider {
  id: string;
  quote(ctx: ConnectorContext, ref: SymbolRef): Promise<Quote>;
  history(
    ctx: ConnectorContext,
    ref: SymbolRef,
    from: LocalDate,
    to: LocalDate,
  ): Promise<DailyClose[]>;
}

/** "BRK.B" as the services write it that put a dash before the class of a US share. */
export function dashedClass(ref: SymbolRef): string {
  const s = ref.symbol.toUpperCase();
  const us =
    ref.currency === 'USD' || ['NYSE', 'NASDAQ', 'ARCA', 'BATS'].includes(ref.exchange ?? '');
  return us ? s.replace(/^([A-Z]+)[./ ]([A-Z])$/, '$1-$2') : s;
}

/**
 * Closes in today's units: one from before a split is divided by it, so a 10
 * for 1 split is no fall of 90%. `newPerOld` is what one unit became at the
 * opening of its day, 1 on every other day. Oldest first.
 */
export function inTodaysUnits(
  rows: readonly { date: LocalDate; close: string; newPerOld: number }[],
): { date: LocalDate; close: string }[] {
  let later = 1;
  return rows
    .toReversed()
    .map(({ date, close, newPerOld }) => {
      const row = {
        date,
        close: later === 1 ? close : String(+(Number(close) / later).toFixed(6)),
      };
      later *= newPerOld;
      return row;
    })
    .reverse();
}

/** Default quote currency for a listing when the provider does not name one. */
export function defaultCurrency(ref: SymbolRef): CurrencyCode {
  if (ref.currency) return ref.currency;
  switch (ref.exchange) {
    case 'NSE':
    case 'BSE':
      return 'INR';
    default:
      return 'USD';
  }
}
