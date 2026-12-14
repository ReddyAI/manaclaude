import { passBalance, todayLocal, type Pass, type PassKind } from '@manaclaude/shared';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState, IconBadge, SectionHeader } from '../../design/components/Decor';
import type { IconName } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { BackAction } from '../planning/BackAction';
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
  const [pulling, setPulling] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const today = todayLocal(now);

  useEffect(() => {
    if (ready) void loadPasses();
  }, [ready, config.scope]);

  if (!ready) {
    return (
      <Screen
        title="Gift cards and passes"
        actions={<BackAction fallback="/accounts" />}
        testID="screen-passes"
      >
        <Card>
          <EmptyState
            icon="cloud-off"
            title="Set up the backend first"
            message="Gift cards and passes are saved on your backend. Set it up in Settings, Backend."
            testID="passes-no-backend"
          />
        </Card>
      </Screen>
    );
  }

  const active = (passes ?? []).filter((p) => !p.archived);
  const archived = (passes ?? []).filter((p) => p.archived);
  return (
    <Screen
      title="Gift cards and passes"
      actions={
        <HStack gap="xs">
          <IconButton
            icon="plus"
            accessibilityLabel="Add a gift card or pass"
            onPress={() => setAdding(true)}
            testID="passes-add"
          />
          <BackAction fallback="/accounts" />
        </HStack>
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
            <View key={g.kind}>
              <SectionHeader title={KIND_PLURAL[g.kind]} />
              <Card padding="none">
                {g.passes.map((p) => (
                  <PassRow key={p.id} pass={p} today={today} />
                ))}
              </Card>
            </View>
          ))}
          {archived.length > 0 ? (
            <VStack gap="sm">
              <HStack>
                <Button
                  label={
                    showArchived ? 'Hide archived' : `Show archived (${String(archived.length)})`
                  }
                  icon="archive"
                  size="sm"
                  variant="ghost"
                  onPress={() => setShowArchived((s) => !s)}
                  testID="passes-archived-toggle"
                />
              </HStack>
              {showArchived ? (
                <View>
                  <SectionHeader title="Archived" />
                  <Card padding="none">
                    {archived.map((p) => (
                      <PassRow key={p.id} pass={p} today={today} />
                    ))}
                  </Card>
                </View>
              ) : null}
            </VStack>
          ) : null}
        </>
      )}
      <PassSheet pass={null} visible={adding} onClose={() => setAdding(false)} />
    </Screen>
  );
}
