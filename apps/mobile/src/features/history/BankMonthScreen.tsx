import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  formatMoney,
  formatMonth,
  type Account,
  type BankBackfillDisposition,
  type BankBackfillRow,
  type YearMonth,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Banner, EmptyState, SectionHeader } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useToday } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { BackAction } from '../planning/BackAction';
import {
  addedText,
  COVERAGE_NOTE,
  fetchOptions,
  groupRows,
  heldText,
  HELD_ORDER,
  isMonth,
  summaryText,
  totalsOf,
} from './backfillModel';
import { historyStore } from './historyApi';
import { monthCounts, withYear } from './historyModel';
import { useBankBackfill } from './useBankBackfill';

/** Rows shown at first in each list; the rest behind "Show all". */
const SHOWN = 30;

function RowLine({ row, testID }: { row: BankBackfillRow; testID?: string }) {
  return (
    <HStack justify="space-between" align="flex-start" gap="sm" testID={testID}>
      <VStack gap="xxs" flex={1}>
        <Text variant="body">{row.name || 'No description'}</Text>
        <Text variant="caption" tone="muted">
          {withYear(row.date)}
        </Text>
      </VStack>
      <MoneyText amount={row.amount} currency={row.currency} size="small" colorize="flow" />
    </HStack>
  );
}

/** One list of rows, the first 30 and a button for the rest; or none until asked. */
function RowList({
  rows,
  id,
  folded = false,
}: {
  rows: readonly BankBackfillRow[];
  id: BankBackfillDisposition;
  folded?: boolean;
}) {
  const [shown, setShown] = useState(folded ? 0 : SHOWN);
  return (
    <VStack gap="xs">
      {rows.slice(0, shown).map((r) => (
        <RowLine key={r.externalId} row={r} testID={`backfill-row-${id}-${r.externalId}`} />
      ))}
      {rows.length > shown ? (
        <HStack>
          <Button
            label={
              shown === 0 ? `Show ${rows.length === 1 ? 'it' : 'them'}` : `Show all ${rows.length}`
            }
            size="sm"
            variant="ghost"
            onPress={() => setShown(rows.length)}
            testID={`backfill-show-${id}`}
          />
        </HStack>
      ) : null}
    </VStack>
  );
}

/**
 * Fetches one saved replacement month from the bank for one account
 * (`/history/fetch?account=<id>&month=<YYYY-MM>`). The Worker asks Sophtron
 * or SimpleFIN for the month, says which rows are new and which are held,
 * and adds the new ones only after "Add", with the preview's token.
 */
export function BankMonthScreen() {
  const params = useLocalSearchParams<{ account?: string; month?: string }>();
  const accountId = typeof params.account === 'string' ? params.account : '';
  const month = typeof params.month === 'string' && isMonth(params.month) ? params.month : null;
  const ready = isBackendReady(useBackendConfig());
  const data = useFinance();
  const store = historyStore.use();
  const today = useToday();
  const account = data.accounts.find((a) => a.id === accountId);
  const connection = account
    ? data.connections.find((c) => c.id === account.connectionId)
    : undefined;
  const saved = store.value?.accounts.find((h) => h.accountId === accountId);
  const options = account ? fetchOptions(account, connection, saved, today) : null;

  useEffect(() => {
    if (ready) void historyStore.load();
  }, [ready]);

  const back = (
    <HStack>
      <Button
        label="Open History sources"
        size="sm"
        variant="secondary"
        onPress={() => router.push('/history')}
        testID="backfill-open-history"
      />
    </HStack>
  );

  let body;
  if (!ready)
    body = (
      <Card>
        <EmptyState
          icon="clock"
          title="Needs your Worker"
          message="Months are fetched by your Worker. Enter its address and token in Settings, Backend."
          testID="backfill-no-backend"
        />
      </Card>
    );
  else if (!month || !account)
    body = (
      <Card>
        <VStack gap="sm">
          <Text variant="body" testID="backfill-bad-link">
            {`This link doesn't name one of your accounts and a month. Open it from History sources, under the account.`}
          </Text>
          {back}
        </VStack>
      </Card>
    );
  else if (store.value === null)
    body = (
      <Card>
        {store.error ? (
          <VStack gap="sm">
            <Text variant="body" testID="backfill-load-error">
              {`The saved history settings could not be loaded. ${store.error}`}
            </Text>
            <HStack>
              <Button
                label="Try again"
                size="sm"
                variant="secondary"
                onPress={() => void historyStore.load()}
                testID="backfill-retry-load"
              />
            </HStack>
          </VStack>
        ) : (
          <Text variant="body" tone="muted" testID="backfill-loading">
            Loading from your Worker...
          </Text>
        )}
      </Card>
    );
  else if (options?.blocked)
    body = (
      <Card>
        <VStack gap="sm">
          <Text variant="body" testID="backfill-blocked">
            {options.blocked}
          </Text>
          {back}
        </VStack>
      </Card>
    );
  else if (!options?.months.includes(month))
    body = (
      <Card>
        <VStack gap="sm">
          <Text variant="body" testID="backfill-not-fetchable">
            {options?.waiting.includes(month)
              ? `${formatMonth(month)} isn't over yet. It can be fetched from the first day of the next month.`
              : saved?.coverage.status === 'unavailable'
                ? `This account's connection is disconnected or needs repair. Repair it on Accounts, then come back.`
                : `${formatMonth(month)} isn't saved as a month the bank replaces for ${account.name}. Tick it under the account in History sources, check and save, then come back.`}
          </Text>
          {back}
        </VStack>
      </Card>
    );
  else body = <FetchMonth account={account} month={month} provider={options.provider ?? ''} />;

  return (
    <Screen
      title="Fetch a month"
      subtitle={
        account && month ? `${account.name}, ${formatMonth(month)}` : 'From the bank, one month'
      }
      actions={<BackAction fallback="/history" />}
      testID="screen-backfill"
    >
      {body}
    </Screen>
  );
}

function FetchMonth({
  account,
  month,
  provider,
}: {
  account: Account;
  month: YearMonth;
  provider: string;
}) {
  const data = useFinance();
  const job = useBankBackfill(account.id, month);
  const now = useMemo(
    () =>
      monthCounts(data.transactions, account.id).find((c) => c.month === month) ?? {
        monefy: 0,
        bank: 0,
        other: 0,
      },
    [data.transactions, account.id, month],
  );
  const groups = useMemo(() => (job.preview ? groupRows(job.preview.rows) : null), [job.preview]);
  const fresh = groups?.new ?? [];
  const m = formatMonth(month);
  const asked = job.preview !== null || job.outcome !== null;

  return (
    <>
      <Card>
        <VStack gap="sm">
          <Text variant="body" tone="muted">
            {`Asks ${provider} for every posted transaction in ${m} for ${account.name}. Only transactions this account doesn't have yet are added, and nothing is saved until you press Add.`}
          </Text>
          <Text variant="caption" tone="muted" testID="backfill-now">
            {`Saved now for ${m}: ${now.bank} from the bank, ${now.monefy} Monefy, ${now.other} other.`}
          </Text>
          <HStack>
            <Button
              label={asked ? 'Ask the bank again' : 'Ask the bank'}
              variant={job.preview ? 'secondary' : 'primary'}
              loading={job.busy === 'ask'}
              disabled={job.busy === 'add'}
              onPress={() => void job.ask()}
              testID="backfill-ask"
            />
          </HStack>
        </VStack>
      </Card>

      {job.outcome?.kind === 'added' ? (
        <Banner tone="accent" icon="check">
          <Text variant="body" testID="backfill-added">
            {addedText(job.outcome.added, month, account.name)}
          </Text>
        </Banner>
      ) : job.outcome?.kind === 'unsure' ? (
        <Banner tone="pending" icon="triangle-alert">
          <Text variant="body" testID="backfill-unsure">
            {job.outcome.text}
          </Text>
        </Banner>
      ) : job.outcome?.kind === 'problem' ? (
        <Banner tone="pending" icon={job.outcome.changed ? 'info' : 'triangle-alert'}>
          <Text variant="body" testID="backfill-problem">
            {job.outcome.text}
          </Text>
        </Banner>
      ) : null}

      {job.preview && groups ? (
        <>
          <Card>
            <VStack gap="sm">
              <Text variant="bodyStrong" testID="backfill-summary">
                {summaryText(job.preview, month)}
              </Text>
              <Text variant="caption" tone="muted">
                {COVERAGE_NOTE}
              </Text>
            </VStack>
          </Card>

          {fresh.length > 0 ? (
            <View>
              <SectionHeader title={`Will be added (${fresh.length})`} />
              <Card>
                <VStack gap="sm">
                  {totalsOf(fresh).map((t) => (
                    <Text
                      key={t.currency}
                      variant="caption"
                      tone="muted"
                      testID={`backfill-totals-${t.currency}`}
                    >
                      {`${t.count} in ${t.currency}: ${formatMoney(t.inflow, t.currency)} in, ${formatMoney(t.outflow, t.currency)} out`}
                    </Text>
                  ))}
                  <RowList rows={fresh} id="new" />
                </VStack>
              </Card>
            </View>
          ) : null}

          {HELD_ORDER.some((d) => groups[d].length > 0) ? (
            <View>
              <SectionHeader title="Not added" />
              <VStack gap="sm">
                {HELD_ORDER.filter((d) => groups[d].length > 0).map((d) => (
                  <Card key={d}>
                    <VStack gap="sm" testID={`backfill-held-${d}`}>
                      <Text variant="caption" tone={d === 'existing' ? 'muted' : 'pending'}>
                        {heldText(d, groups[d].length, account.currency)}
                      </Text>
                      <RowList rows={groups[d]} id={d} folded={d === 'existing'} />
                    </VStack>
                  </Card>
                ))}
              </VStack>
            </View>
          ) : null}

          <View style={styles.last}>
            <Button
              label={
                fresh.length === 0
                  ? 'Nothing to add'
                  : `Add ${fresh.length} ${fresh.length === 1 ? 'transaction' : 'transactions'}`
              }
              loading={job.busy === 'add'}
              disabled={fresh.length === 0 || job.busy === 'ask'}
              onPress={() => void job.add()}
              testID="backfill-add"
            />
            <Text variant="caption" tone="muted">
              {`${provider} is asked once more. Only the rows listed under "Will be added" are saved, and only if its answer is the same as this preview.`}
            </Text>
          </View>
        </>
      ) : null}

      <Card>
        <VStack gap="sm">
          <Text variant="caption" tone="muted">
            {`A bank statement file can fill ${m} too, including the rows held here. Its preview asks about each possible duplicate.`}
          </Text>
          <HStack>
            <Button
              label="Import a statement instead"
              size="sm"
              variant="ghost"
              onPress={() => router.push('/import')}
              testID="backfill-import"
            />
          </HStack>
        </VStack>
      </Card>
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  last: { gap: theme.space.xs, paddingBottom: theme.space.lg },
}));
