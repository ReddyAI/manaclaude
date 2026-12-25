import type { Holding, MinorUnits, Security } from '@manaclaude/shared';
import { useWide } from '../../design/components/Columns';
import { Avatar } from '../../design/components/Decor';
import { HStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { Tile, TileStrip } from '../../design/components/TileStrip';
import { goTo } from '../../navigation/navigate';
import { Amount } from '../currency/Amount';
import { ASSET_CLASS, pct } from './assetClass';
import type { Position } from './useInvested';

const EACH_WAY = 3;

interface Mover {
  /** The biggest holding of it; its page names the others. */
  h: Holding;
  sec: Security | undefined;
  pct: number;
  /** What it did to everything you hold of it, in the currency of the security. */
  change: MinorUnits;
}

/** What went up and down the most on the last trading day, each security once. */
export function movers(positions: readonly Position[]): Mover[] {
  const once = new Map<string, Mover>();
  // They come biggest first, so the first holding of a security is its biggest.
  for (const { h, sec, move } of positions) {
    if (!move || move.pct === 0) continue;
    const seen = once.get(h.securityId);
    if (seen) seen.change += move.change;
    else once.set(h.securityId, { h, sec, pct: move.pct, change: move.change });
  }
  const all = [...once.values()].sort((a, b) => b.pct - a.pct);
  return [
    ...all.filter((m) => m.pct > 0).slice(0, EACH_WAY),
    ...all.filter((m) => m.pct < 0).slice(-EACH_WAY),
  ];
}

/** A strip to flick through on a phone, rows in the side column of a wide screen. */
export function MoversSection({
  positions,
  when,
}: {
  positions: readonly Position[];
  /** "today", "on Friday". */
  when: string;
}) {
  const wide = useWide();
  const list = movers(positions);
  if (list.length === 0) return null;
  const parts = list.map((m) => {
    const symbol = m.sec?.symbol ?? m.h.securityId;
    return {
      ...m,
      symbol,
      avatar: (
        <Avatar
          label={symbol}
          color={ASSET_CLASS[m.sec?.assetClass ?? 'other'].color}
          size={wide ? 'md' : 'sm'}
        />
      ),
      percent: (
        <Text variant="amount" numeric tone={m.pct > 0 ? 'income' : 'spending'}>
          {pct(m.pct, 2)}
        </Text>
      ),
      money: (
        <Amount
          amount={m.change}
          currency={m.h.currency}
          size="small"
          tone="muted"
          align={wide ? 'right' : 'left'}
          format={{ cents: 'never', sign: 'always' }}
        />
      ),
      open: () => goTo(`/networth/investments/${m.h.id}`),
      testID: `mover-${m.h.securityId}`,
    };
  });
  return (
    <Section title="Movers" note={when} testID="invest-movers">
      {wide ? (
        parts.map((p) => (
          <ListRow
            key={p.testID}
            title={p.symbol}
            subtitle={p.sec?.name}
            leading={p.avatar}
            trailing={
              <>
                {p.percent}
                {p.money}
              </>
            }
            onPress={p.open}
            testID={p.testID}
          />
        ))
      ) : (
        <TileStrip>
          {parts.map((p) => (
            <Tile
              key={p.testID}
              onPress={p.open}
              accessibilityLabel={`${p.symbol}, ${pct(p.pct, 2)}`}
              testID={p.testID}
            >
              <HStack gap="sm">
                {p.avatar}
                <Text variant="label" numberOfLines={1}>
                  {p.symbol}
                </Text>
              </HStack>
              {p.percent}
              {p.money}
            </Tile>
          ))}
        </TileStrip>
      )}
    </Section>
  );
}
