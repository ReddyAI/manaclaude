import { getConnector, LINK_ORDER } from '@manaclaude/connectors/registry';
import type { LinkConnectorOption, LinkKind, LinkOptionsResponse } from '@manaclaude/shared';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator } from 'react-native';
import { Columns, splitEvenly, useWide } from '../../design/components/Columns';
import { Badge } from '../../design/components/Controls';
import { Banner, IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { errorText } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { linkApi } from './linkApi';

const SECTIONS: { kind: LinkKind; title: string; icon: 'landmark' | 'trending-up' | 'coins' }[] = [
  { kind: 'bank', title: 'Banks and cards', icon: 'landmark' },
  { kind: 'brokerage', title: 'Brokerages', icon: 'trending-up' },
  { kind: 'crypto', title: 'Crypto exchanges and wallets', icon: 'coins' },
];

const NOTES: Record<string, string> = {
  sophtron: 'Free, 10,000 requests a month',
  simplefin: '$15 a year, 25 banks, one refresh a day',
  plaid: 'Only for a bank the other two cannot reach',
  snaptrade: 'Robinhood, E*TRADE, Zerodha and more',
  zerodha_kite: 'Zerodha direct; log in once a day',
  coinbase: 'A read-only API key',
  wazirx: 'A read-only API key',
  kraken: 'A read-only API key',
  binance: 'A read-only API key, Binance.US or Binance.com',
  coinstats: 'Exchanges and wallets you track in CoinStats',
  onchain: 'A public wallet address: Bitcoin, Ethereum, Solana, Polkadot, Cosmos',
  wise: 'Your Wise balances, with a read-only token',
  ibkr_flex: 'Interactive Brokers, with a Flex token and query',
  lunch_flow: 'Paid; reaches banks the free links cannot (MX, Finicity, Stripe)',
  trading212: 'UK and EU; an API key and its secret',
  questrade: 'Canada; a token from the API centre',
  indexa: 'Spain; an API token',
  coinspot: 'Australia; a read-only API key',
  akahu: 'New Zealand banks, with your Akahu tokens',
  up: 'Australia; a personal access token',
  redbark: 'Australian banks, with a Redbark API key',
  monobank: 'Ukraine; a personal token',
  fio: 'Czech Republic; a read-only token',
  enable_banking: "UK and EU banks; you approve access on your bank's page",
  trade_republic: 'EU; phone, PIN and a code from the app (experimental)',
  rentcast: 'Value of a US home from its address; refreshed monthly',
  realie: 'Value from US county records; refreshed monthly',
};

/** Regions shown in the main sections; a connector for none of them goes under Other countries. */
const HOME_REGIONS = new Set(['US', 'IN', 'Global']);

export function isAbroad(id: string): boolean {
  const regions = getConnector(id)?.regions ?? [];
  return regions.length > 0 && !regions.some((r) => HOME_REGIONS.has(r));
}

/** Only a connector the order is built around gets "Try first", never a direct or paid link. */
function canTryFirst(kind: LinkKind, id: string): boolean {
  return (LINK_ORDER[kind] as readonly string[]).includes(id);
}

function optionsFor(options: LinkOptionsResponse, kind: LinkKind): LinkConnectorOption[] {
  return options.order[kind]
    .map((id) => options.connectors.find((c) => c.id === id))
    .filter((c): c is LinkConnectorOption => !!c);
}

/** Can be linked now, only needs something set up first, or can't be used and isn't shown. */
type LinkState = 'now' | 'setup' | 'never';
const stateOf = (o: LinkConnectorOption): LinkState =>
  o.blockedReason === null ? 'now' : !o.configured && o.slots.left !== 0 ? 'setup' : 'never';

// Plaid stays tappable while it is switched off, so its confirmation can be seen; the backend refuses the call.
const isBlocked = (o: LinkConnectorOption): boolean => stateOf(o) !== 'now' && o.id !== 'plaid';

export function slotText(o: LinkConnectorOption): string | null {
  if (o.slots.total === null || o.slots.total === 0) return null;
  return `${o.slots.left} of ${o.slots.total} ${o.slots.lifetime ? 'lifetime logins' : 'connections'} left`;
}

/**
 * Add account (session E2): what can be linked now, in the order to try them.
 * Those that need a key first, and those for other countries, are folded away.
 * US banks and cards: Sophtron, SimpleFIN, then Plaid; Wise direct after them,
 * then Lunch Flow (paid). Brokerages: SnapTrade, Zerodha Kite, Sophtron; IBKR
 * Flex direct after them. Crypto: the exchange's own API, CoinStats, or a
 * public address. India NRE and NRO: statement import.
 */
export function LinkHomeScreen() {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const wide = useWide();
  const [options, setOptions] = useState<LinkOptionsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<Partial<Record<'setup' | 'abroad', boolean>>>({});

  useEffect(() => {
    if (!ready) return;
    let live = true;
    linkApi.options().then(
      (o) => live && setOptions(o),
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [ready]);

  const row = (
    o: LinkConnectorOption,
    first: boolean,
    icon: string,
    kind: LinkKind | 'property',
  ) => {
    const blocked = isBlocked(o);
    return (
      <ListRow
        key={o.id}
        title={o.name}
        subtitle={o.blockedReason ?? [NOTES[o.id], slotText(o)].filter(Boolean).join(' · ')}
        subtitleLines={blocked ? 6 : 2}
        leading={<IconBadge icon={icon as 'landmark'} color={blocked ? 'c12' : 'c1'} />}
        trailing={first && !blocked ? <Badge label="Try first" tone="accent" /> : undefined}
        dimmed={blocked}
        showChevron={!blocked}
        onPress={
          blocked
            ? undefined
            : () => router.push({ pathname: '/link/[connector]', params: { connector: o.id } })
        }
        testID={`link-${kind}-${o.id}`}
      />
    );
  };

  const sections: { weight: number; node: ReactNode }[] = [];
  const add = (title: string, rows: ReactNode[], fold?: 'setup' | 'abroad') => {
    if (rows.length === 0) return;
    const open = fold === undefined || unfolded[fold] === true;
    // Rows plus the title: how tall the section is, to even out two columns.
    sections.push({
      weight: open ? rows.length + 1 : 1,
      node: (
        <Section
          key={title}
          title={title}
          note={fold ? String(rows.length) : undefined}
          expanded={fold ? open : undefined}
          onToggle={fold ? () => setUnfolded((u) => ({ ...u, [fold]: !open })) : undefined}
          titleTestID={fold ? `link-fold-${fold}` : undefined}
        >
          {rows}
        </Section>
      ),
    });
  };
  const all = options
    ? [
        ...SECTIONS.flatMap((s) =>
          optionsFor(options, s.kind).map((o) => ({ o, kind: s.kind, icon: s.icon as string })),
        ),
        ...(options.order.property ?? [])
          .map((id) => options.connectors.find((c) => c.id === id))
          .filter((c): c is LinkConnectorOption => !!c)
          .map((o) => ({ o, kind: 'property' as const, icon: 'home' })),
      ].filter(({ o }) => stateOf(o) !== 'never')
    : [];
  const here = all.filter(({ o }) => !isAbroad(o.id));
  const rowsOf = (kind: LinkKind | 'property') => {
    const list = here.filter((x) => x.kind === kind && stateOf(x.o) === 'now');
    const first =
      kind === 'property' ? undefined : list.find(({ o }) => canTryFirst(kind, o.id))?.o.id;
    return list.map((x) => row(x.o, x.o.id === first, x.icon, kind));
  };
  for (const s of SECTIONS) add(s.title, rowsOf(s.kind));
  if (ready)
    add('India NRE and NRO', [
      <ListRow
        key="import"
        title="Import a statement"
        subtitle="PDF or CSV from your bank, also OFX and QIF"
        leading={<IconBadge icon="file-up" color="c5" />}
        showChevron
        onPress={() => router.push('/import')}
        testID="link-import"
      />,
    ]);
  add('Property values', rowsOf('property'));
  // One that does banks and brokers alike needs its key once.
  const setup = here.filter(
    (x, i) => stateOf(x.o) === 'setup' && here.findIndex((y) => y.o.id === x.o.id) === i,
  );
  add(
    'Needs a key first',
    setup.map((x) => row(x.o, false, x.icon, x.kind)),
    'setup',
  );
  add(
    'Other countries',
    (['now', 'setup'] as const).flatMap((use) =>
      all
        .filter(({ o }) => isAbroad(o.id) && stateOf(o) === use)
        .map((x) => row(x.o, false, x.icon, x.kind)),
    ),
    'abroad',
  );
  const [left, right] = wide ? splitEvenly(sections) : [sections.map((s) => s.node), null];

  return (
    <Screen title="Add account" back="/accounts" testID="screen-link">
      {!ready ? <NeedsBackend why="Logins are kept and synced by your backend." /> : null}
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption">{error}</Text>
        </Banner>
      ) : null}
      {ready && !options && !error ? <ActivityIndicator accessibilityLabel="Loading" /> : null}
      {options && !options.credentialsReady ? (
        <Banner tone="pending" icon="lock">
          <Text variant="caption">
            {
              "CREDENTIALS_SECRET is not set on the backend, so logins can't be saved yet. Add it as a GitHub secret and run the deploy again."
            }
          </Text>
        </Banner>
      ) : null}
      <Columns even main={left} side={right} />
    </Screen>
  );
}
