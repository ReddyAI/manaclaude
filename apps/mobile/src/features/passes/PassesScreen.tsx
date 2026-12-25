import {
  giftCardsWorth,
  passBalance,
  todayLocal,
  type Pass,
  type PassKind,
} from '@manaclaude/shared';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState, IconBadge } from '../../design/components/Decor';
import { SwitchRow } from '../../design/components/Form';
import type { IconName } from '../../design/components/Icon';
import { VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { updateSettings, useSettings } from '../../data/settingsStore';
import { useMoneyDisplay } from '../currency/useMoneyDisplay';
import { expiryText, expiryTone, groupByKind, KIND_PLURAL } from './passEdit';
import { PassSheet } from './PassSheet';
import { loadPasses, usePasses } from './passesStore';

export const KIND_ICON: Record<PassKind, IconName> = {
  gift_card: 'gift',
  membership: 'credit-card',
  loyalty: 'sparkles',
  ticket: 'ticket',
  other: 'tag',
};

export const KIND_COLOR = {
  gift_card: 'c2',
  membership: 'c5',
  loyalty: 'c8',
  ticket: 'c11',
  other: 'c3',
} as const;

const TONE = { ok: 'muted', soon: 'pending', past: 'danger' } as const;

function PassRow({ pass, today }: { pass: Pass; today: string }) {
  const balance = passBalance(pass);
  const tone = expiryTone(pass.expiresOn, today);
  return (
    <ListRow
      title={pass.name}
      subtitle={pass.merchant ?? undefined}
      leading={<IconBadge icon={KIND_ICON[pass.kind]} color={KIND_COLOR[pass.kind]} />}
      trailing={
        balance !== null || pass.expiresOn ? (
          <VStack gap="none" align="flex-end">
            {balance !== null && pass.currency ? (
              <MoneyText
                amount={balance}
                currency={pass.currency}
                size="small"
                testID={`pass-balance-${pass.id}`}
              />
            ) : null}
            {pass.expiresOn ? (
              <Text variant="caption" tone={TONE[tone]} testID={`pass-expiry-${pass.id}`}>
                {expiryText(pass.expiresOn, today)}
              </Text>
            ) : null}
          </VStack>
        ) : undefined
      }
      dimmed={pass.archived}
      accessibilityLabel={pass.name}
      onPress={() => router.push({ pathname: '/passes/[id]', params: { id: pass.id } })}
      showChevron
      testID={`pass-${pass.id}`}
    />
  );
}

/**
 * Gift cards and passes (GET /v1/passes), grouped by kind: each with its
 * balance for a gift card and when it expires, in the warning colour within
 * 30 days and once past. Archived ones sit in their own section, shown on a
 * tap. They are kept by the Worker, so without one this says how to set it up.
 */
export function PassesScreen({ now }: { now?: Date } = {}) {
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { passes, loading, error } = usePasses();
  const { theme } = useUnistyles();
  const { reportCurrency, convert } = useMoneyDisplay();
  const { giftCardsInNetWorth } = useSettings();
  const [pulling, setPulling] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const today = todayLocal(now);

  useEffect(() => {
    if (ready) void loadPasses();
  }, [ready, config.scope]);

  if (!ready) {
    return (
      <Screen title="Gift cards and passes" back="/accounts" width="narrow" testID="screen-passes">
        <NeedsBackend
          why="Gift cards and passes are kept on your backend."
          testID="passes-no-backend"
        />
      </Screen>
    );
  }

  // A card in a currency with no exchange rate adds nothing here; its row still says what is left.
  const worth = [...giftCardsWorth(passes ?? [], today)].reduce(
    (sum, [from, amount]) => sum + (convert(amount, from, reportCurrency) ?? 0),
    0,
  );
  const active = (passes ?? []).filter((p) => !p.archived);
  const archived = (passes ?? []).filter((p) => p.archived);
  return (
    <Screen
      title="Gift cards and passes"
      back="/accounts"
      actions={
        <IconButton
          icon="plus"
          accessibilityLabel="Add a gift card or pass"
          onPress={() => setAdding(true)}
          testID="passes-add"
        />
      }
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={theme.colors.accent}
          colors={[theme.colors.accent]}
          onRefresh={() => {
            setPulling(true);
            void loadPasses().finally(() => setPulling(false));
          }}
        />
      }
      width="narrow"
      testID="screen-passes"
    >
      {error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="passes-error">
            {error}
          </Text>
        </Banner>
      ) : null}
      {passes === null ? (
        loading ? (
          <Text variant="caption" tone="muted" testID="passes-loading">
            Loading...
          </Text>
        ) : null
      ) : active.length === 0 && archived.length === 0 ? (
        <Card>
          <EmptyState
            icon="ticket"
            title="No gift cards or passes yet"
            message="Add a gift card to keep its balance, or a membership or ticket to show its barcode at the till."
            actionLabel="Add one"
            onAction={() => setAdding(true)}
            testID="passes-empty"
          />
        </Card>
      ) : (
        <>
          {active.length === 0 ? (
            <Text variant="caption" tone="muted" testID="passes-all-archived">
              Everything here is archived.
            </Text>
          ) : null}
          {groupByKind(active).map((g) => (
            <Section
              key={g.kind}
              title={KIND_PLURAL[g.kind]}
              trailing={
                g.kind === 'gift_card' && g.passes.length > 1 ? (
                  <MoneyText amount={worth} currency={reportCurrency} testID="passes-worth" />
                ) : undefined
              }
            >
              {g.passes.map((p) => (
                <PassRow key={p.id} pass={p} today={today} />
              ))}
            </Section>
          ))}
          {active.some((p) => passBalance(p) !== null) ? (
            <Card>
              <SwitchRow
                title="Count gift cards in net worth"
                note="Adds what is left on them. Archived and expired cards count as nothing."
                value={giftCardsInNetWorth === true}
                onValueChange={(on) => updateSettings({ giftCardsInNetWorth: on })}
                testID="passes-in-net-worth"
              />
            </Card>
          ) : null}
          {archived.length > 0 ? (
            <Section
              title="Archived"
              note={String(archived.length)}
              expanded={showArchived}
              onToggle={() => setShowArchived((s) => !s)}
              titleLabel={`Archived, ${archived.length}`}
              titleTestID="passes-archived-toggle"
            >
              {archived.map((p) => (
                <PassRow key={p.id} pass={p} today={today} />
              ))}
            </Section>
          ) : null}
        </>
      )}
      <PassSheet pass={null} visible={adding} onClose={() => setAdding(false)} />
    </Screen>
  );
}
