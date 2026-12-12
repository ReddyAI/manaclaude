import type { KeyConnectorId, KeyLinkRequest } from '@manaclaude/shared';
import type { Credentials } from '../sync/credentials';
import { badRequest } from '../util/errors';

/**
 * Connectors linked with a key or token pasted into the app. Each names the
 * credentials its adapter reads (connectors/src/adapters/<id>), what the
 * second field holds, and what to say when the provider refuses the key.
 */
interface KeyLink {
  name: string;
  key: string;
  /** Null when the key is the whole login (Wise, Up, Monobank and the other tokens). */
  secret: { name: string; label: string; shape: RegExp; hint: string } | null;
  rejected: string;
  /**
   * Why the key is not checked before it is saved. The first sync is the
   * check: a refused key leaves the connection waiting for a repair.
   */
  skipCheck?: string;
}

/** A token that is the whole login: saved under one name, no second field. */
const TOKEN = (key: string, name: string, rejected: string): KeyLink => ({
  name,
  key,
  secret: null,
  rejected,
});

const PAIR = (prefix: string, name: string): KeyLink => ({
  name,
  key: `${prefix}_API_KEY`,
  secret: {
    name: `${prefix}_API_SECRET`,
    label: 'secret',
    shape: /^\S[\s\S]{6,}\S$/,
    hint: 'Paste the whole secret.',
  },
  rejected: `${name} did not accept this key. Make a read-only key and paste both parts again.`,
});

export const KEY_LINKS: Record<KeyConnectorId, KeyLink> = {
  coinbase: PAIR('COINBASE', 'Coinbase'),
  wazirx: PAIR('WAZIRX', 'WazirX'),
  kraken: PAIR('KRAKEN', 'Kraken'),
  binance: PAIR('BINANCE', 'Binance'),
  coinstats: {
    name: 'CoinStats',
    key: 'COINSTATS_API_KEY',
    secret: {
      name: 'COINSTATS_PORTFOLIO_ID',
      label: 'portfolio ID',
      shape: /^[A-Za-z0-9_-]{4,100}$/,
      hint: 'The portfolio ID has only letters, digits, "-" and "_".',
    },
    rejected: 'CoinStats did not accept this key or portfolio ID. Check both and paste them again.',
  },
  wise: TOKEN(
    'WISE_API_TOKEN',
    'Wise',
    'Wise did not accept this token. Make a new read-only token and paste it again.',
  ),
  ibkr_flex: {
    name: 'Interactive Brokers',
    key: 'IBKR_FLEX_TOKEN',
    secret: {
      name: 'IBKR_FLEX_QUERY_ID',
      label: 'query ID',
      shape: /^\d{3,12}$/,
      hint: 'The Flex query ID is a number, for example 123456.',
    },
    rejected:
      'Interactive Brokers did not accept this Flex token or query ID. Check both in Client Portal and paste them again.',
  },
  lunch_flow: TOKEN(
    'LUNCHFLOW_API_KEY',
    'Lunch Flow',
    'Lunch Flow did not accept this API key. Copy it again from your Lunch Flow dashboard and paste it.',
  ),
  trading212: {
    ...PAIR('T212', 'Trading 212'),
    rejected:
      'Trading 212 did not accept this key. Make a new API key with read access and paste the key and its secret again.',
  },
  questrade: {
    ...TOKEN(
      'QUESTRADE_REFRESH_TOKEN',
      'Questrade',
      'Questrade did not accept this token. Make a new one in the API centre and paste it again.',
    ),
    skipCheck:
      'Questrade replaces the token every time it is used, so a check would spend the one being saved.',
  },
  indexa: TOKEN(
    'INDEXA_API_TOKEN',
    'Indexa Capital',
    'Indexa Capital did not accept this token. Make a new one in your user settings and paste it again.',
  ),
  coinspot: PAIR('COINSPOT', 'CoinSpot'),
  akahu: {
    name: 'Akahu',
    key: 'AKAHU_USER_TOKEN',
    secret: {
      name: 'AKAHU_APP_TOKEN',
      label: 'app ID token',
      shape: /^\S{8,500}$/,
      hint: 'Paste the whole app ID token, with no spaces.',
    },
    rejected:
      'Akahu did not accept these tokens. Copy the user access token and the app ID token from my.akahu.nz again.',
  },
  up: TOKEN(
    'UP_ACCESS_TOKEN',
    'Up',
    'Up did not accept this token. Make a new personal access token and paste it again.',
  ),
  redbark: TOKEN(
    'REDBARK_API_KEY',
    'Redbark',
    'Redbark did not accept this API key. Make a new key and paste it again.',
  ),
  monobank: {
    ...TOKEN(
      'MONOBANK_TOKEN',
      'Monobank',
      'Monobank did not accept this token. Get a new one at api.monobank.ua and paste it again.',
    ),
    skipCheck:
      'Monobank answers the account list once a minute, and the first sync needs that answer.',
  },
  fio: {
    ...TOKEN(
      'FIO_TOKEN',
      'Fio banka',
      'Fio banka did not accept this token. Make a new read-only token in internet banking and paste it again.',
    ),
    skipCheck:
      'Fio answers one request every 30 seconds per token, and the first sync needs that answer.',
  },
};

export const KEY_CONNECTORS = Object.keys(KEY_LINKS) as [KeyConnectorId, ...KeyConnectorId[]];

/** Where Binance keys are used: Binance.US is the only one open to US residents. */
export const BINANCE_SITES = {
  us: 'https://api.binance.us',
  global: 'https://api.binance.com',
} as const;

/**
 * The credentials to save for one pasted key, or a 400 that says what to fix.
 * Binance keeps the site it was made on, so a repair can move it either way.
 */
export function keyCredentials(b: KeyLinkRequest): Credentials {
  const spec = KEY_LINKS[b.connectorId];
  const out: Credentials = { [spec.key]: b.apiKey.trim() };
  if (spec.secret) {
    const secret = (b.apiSecret ?? '').trim();
    if (!secret) throw badRequest(`Paste the ${spec.secret.label} too.`, 'link_input');
    if (!spec.secret.shape.test(secret))
      throw badRequest(
        `That ${spec.secret.label} does not look right. ${spec.secret.hint}`,
        'link_input',
      );
    out[spec.secret.name] = secret;
  }
  if (b.connectorId === 'binance') {
    if (!b.site)
      throw badRequest(
        'Say which Binance the key is from: Binance.US or Binance.com.',
        'link_input',
      );
    out.BINANCE_BASE_URL = BINANCE_SITES[b.site];
  }
  return out;
}
