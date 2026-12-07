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
  /** Null when the key is the whole login (Wise). */
  secret: { name: string; label: string; shape: RegExp; hint: string } | null;
  rejected: string;
}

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
  wise: {
    name: 'Wise',
    key: 'WISE_API_TOKEN',
    secret: null,
    rejected: 'Wise did not accept this token. Make a new read-only token and paste it again.',
  },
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
