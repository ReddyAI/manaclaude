import type { CurrencyCode } from '@manaclaude/shared';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { SegmentedControl } from '../../design/components/Controls';
import { Banner, IconBadge } from '../../design/components/Decor';
import { ListRow } from '../../design/components/ListRow';
import { HStack, VStack } from '../../design/components/Layout';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { Text } from '../../design/components/Text';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { CsvColumnsCard } from './CsvColumnsCard';
import { DestinationCard } from './DestinationCard';
import { ImportHistory } from './ImportHistory';
import { SavedLayouts } from './SavedLayouts';
import { planImport, requestKey } from './importFlow';
import { PreviewCard, TotalsTable } from './PreviewCard';
import { DuplicateReviewCard, ParseErrorsCard } from './ReviewCards';
import { useImportFlow } from './useImportFlow';
import { VenmoSheet } from './VenmoSheet';
import { WhatToImportCard } from './WhatToImportCard';

type Tab = 'import' | 'history' | 'layouts';
const TABS = [
  { value: 'import', label: 'Import' },
  { value: 'history', label: 'History' },
  { value: 'layouts', label: 'File layouts' },
] as const;

/**
 * Import a statement or an app's history (Monefy, Venmo, bank CSV, OFX, QIF, PDF).
 * Pick a file, say which dates and where each account in it goes, read the
 * preview, answer what needs an answer (date order, unreadable lines,
 * possible duplicates), then import. Nothing is saved before that last
 * press, the result can be undone, and every import is listed under History.
 */
export function ImportScreen() {
  const config = useBackendConfig();
  const data = useFinance();
  const settings = useSettings();
  const flow = useImportFlow();
  const { state } = flow;
  const { file, options, used, preview, review, busy, saved, unsure } = state;
  const [tab, setTab] = useState<Tab>('import');
  const [showColumns, setShowColumns] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [venmoOpen, setVenmoOpen] = useState(false);

  const currencies = useMemo(
    () => [
      ...new Set<CurrencyCode>([
        settings.primaryCurrency,
        settings.secondaryCurrency,
        'USD',
        'INR',
      ]),
    ],
    [settings.primaryCurrency, settings.secondaryCurrency],
  );

  if (!isBackendReady(config)) {
    return (
      <Screen title="Import a statement" back="/accounts" width="narrow" testID="screen-import">
        <NeedsBackend why="Files are read and stored by your backend." />
      </Screen>
    );
  }

  const plan = preview ? planImport(preview, options, used, review, data.accounts) : null;
  const stale = preview !== null && requestKey(options) !== requestKey(used);
  const csv = preview && preview.sourceFormat !== 'monefy' ? preview.csv : null;
  const shownMapping = options.mapping ?? preview?.mapping ?? csv?.suggestedMapping ?? null;
  const needsMapping = preview?.status === 'needs_mapping';
  const working = busy !== null;
  const rowsToSave = plan ? plan.importing.length + plan.named : 0;

  const body = () => {
    if (saved) {
      const { result } = saved;
      const undone = state.undone !== null;
      const named = result.bankLinesNamed ?? 0;
      return (
        <Card>
          <VStack gap="md">
            <Text variant="headline">{undone ? 'Import undone' : 'Imported'}</Text>
            {undone ? (
              <Text variant="body" tone="muted" testID="import-undone">
                {`Removed ${state.undone} ${state.undone === 1 ? 'transaction' : 'transactions'} from ${saved.fileName}. The file stays in the vault. Accounts and categories the import made are still there.${
                  state.undoneMetadata
                    ? `${state.undoneMetadata.restored ? ` ${named ? 'Names and notes' : 'Notes and categories'} copied onto ${state.undoneMetadata.restored} saved ${state.undoneMetadata.restored === 1 ? 'transaction were' : 'transactions were'} put back as they were.` : ''}${state.undoneMetadata.kept ? ` ${state.undoneMetadata.kept} ${state.undoneMetadata.kept === 1 ? 'was' : 'were'} changed after the import, so ${state.undoneMetadata.kept === 1 ? 'it keeps' : 'they keep'} what ${state.undoneMetadata.kept === 1 ? 'it has' : 'they have'} now.` : ''}`
                    : ''
                }`}
              </Text>
            ) : (
              <>
                <Text variant="body" tone="muted" testID="import-result">
                  {`${result.added} added, ${result.matched - named} already there, ${result.skipped} left out${result.policyExcluded ? ` (${result.policyExcluded} of them by History sources)` : ''}.${named ? ` ${named} ${named === 1 ? 'payment' : 'payments'} on your bank's list got the name and the note.` : ''}${result.linked ? ` ${result.linked} linked as ${result.linked === 1 ? 'a transfer' : 'transfers'}.` : ''}${result.metadataMerged ? ` Notes or categories copied onto ${result.metadataMerged} saved ${result.metadataMerged === 1 ? 'transaction' : 'transactions'}.` : ''}`}
                </Text>
                {(result.warnings ?? []).map((w) => (
                  <Banner key={w} tone="pending" icon="triangle-alert">
                    <Text variant="caption" testID="import-save-warning">
                      {`${w} The rows are saved; do not import this file again.`}
                    </Text>
                  </Banner>
                ))}
                <TotalsTable totals={saved.totals} />
                {saved.totals.length === 0 ? (
                  <Text variant="caption" tone="faint">
                    The answer to the save was lost on the way, so these counts were read back from
                    your backend. The import is listed under History.
                  </Text>
                ) : null}
              </>
            )}
            {!undone && confirmUndo ? (
              <VStack gap="xs">
                <Text variant="caption">
                  {result.added === 0 && named > 0
                    ? `Take the names and notes off ${named} of your bank's lines?`
                    : `Remove the ${result.added} ${result.added === 1 ? 'transaction' : 'transactions'} this import added${named > 0 ? `, and the names and notes on ${named} of your bank's lines` : ''}?`}
                </Text>
                <HStack gap="sm">
                  <Button
                    label="Yes, remove them"
                    size="sm"
                    variant="danger"
                    loading={busy === 'undo'}
                    onPress={() => void flow.undo()}
                    testID="import-undo-confirm"
                  />
                  <Button
                    label="Keep"
                    size="sm"
                    variant="ghost"
                    onPress={() => setConfirmUndo(false)}
                  />
                </HStack>
              </VStack>
            ) : null}
            <HStack gap="sm" wrap>
              <Button label="Back to accounts" onPress={() => router.replace('/accounts')} />
              <Button
                label="Import another"
                variant="secondary"
                onPress={() => {
                  setConfirmUndo(false);
                  flow.reset();
                }}
                testID="import-another"
              />
              {!undone && !confirmUndo ? (
                <Button
                  label="Undo this import"
                  variant="ghost"
                  onPress={() => setConfirmUndo(true)}
                  testID="import-undo"
                />
              ) : null}
            </HStack>
          </VStack>
        </Card>
      );
    }

    if (unsure) {
      return (
        <Card>
          <VStack gap="md" testID="import-unsure">
            <Text variant="headline">
              {unsure.state === 'saving' ? 'Still saving' : 'Not sure this was saved'}
            </Text>
            <Text variant="body" tone="muted">
              {unsure.state === 'saving'
                ? `Your backend says the import of ${unsure.fileName} is being saved, or a save was cut off part way. A cut-off save keeps nothing. Check again in a minute. If it still says this after five minutes, nothing was saved and you can import again.`
                : `The connection dropped while ${unsure.fileName} was being saved, and your backend can't be reached to ask. Do not import the file again yet: check first, so nothing is added twice.`}
            </Text>
            <HStack gap="sm" wrap>
              <Button
                label="Check again"
                loading={busy === 'check'}
                onPress={() => void flow.check(unsure.importId, unsure.fileName)}
                testID="import-check"
              />
              {unsure.state === 'saving' && preview?.importId === unsure.importId ? (
                <Button
                  label="Try saving again"
                  variant="secondary"
                  loading={busy === 'save'}
                  onPress={() => void flow.save()}
                  testID="import-retry"
                />
              ) : null}
              <Button label="Start over" variant="ghost" onPress={flow.reset} />
            </HStack>
          </VStack>
        </Card>
      );
    }

    return (
      <>
        <Section title="1. File" padded>
          <VStack gap="md">
            <Text variant="body" tone={file ? undefined : 'muted'}>
              {file ? file.name : 'Monefy, Venmo or bank CSV, OFX, QFX, QIF or PDF'}
            </Text>
            <HStack gap="sm">
              <Button
                label={file ? 'Pick another' : 'Pick a file'}
                icon="file-up"
                variant={file ? 'secondary' : 'primary'}
                loading={busy === 'pick'}
                onPress={() => void flow.pick()}
                yours
                testID="import-pick"
              />
            </HStack>
          </VStack>
        </Section>

        {file ? (
          <>
            <WhatToImportCard
              options={options}
              used={used}
              preview={preview}
              fileSpan={state.fileSpan}
              currencies={currencies}
              onChange={flow.setOptions}
            />

            <DestinationCard
              options={options}
              preview={preview}
              accounts={data.accounts}
              currencies={currencies}
              manualAccounts={state.manualAccounts}
              creating={busy === 'account'}
              pendingAccount={state.pendingAccount}
              onChange={flow.setOptions}
              onCreateAccount={flow.createAccount}
              onRetryAccount={() => void flow.retryAccount()}
              onForgetAccount={() => void flow.forgetAccount()}
            />

            {csv && shownMapping ? (
              needsMapping || showColumns ? (
                <CsvColumnsCard
                  csv={csv}
                  mapping={shownMapping}
                  options={options}
                  unsure={needsMapping}
                  onChange={flow.setOptions}
                />
              ) : (
                <HStack gap="sm" align="center" wrap>
                  {state.savedLayout ? (
                    <Text variant="caption" tone="faint" testID="import-saved-layout">
                      Read with the column layout saved from an earlier file of this bank.
                    </Text>
                  ) : null}
                  <Button
                    label="Change the columns or skip lines at the top"
                    size="sm"
                    variant="ghost"
                    icon="sliders-horizontal"
                    onPress={() => setShowColumns(true)}
                    testID="import-show-columns"
                  />
                </HStack>
              )
            ) : null}

            <HStack gap="sm" align="center" wrap>
              <Button
                label={preview ? 'Update the preview' : 'Show the preview'}
                variant={preview && !stale ? 'secondary' : 'primary'}
                loading={busy === 'preview'}
                disabled={working && busy !== 'preview'}
                onPress={() => void flow.loadPreview()}
                testID="import-preview"
              />
              {stale ? (
                <Text variant="caption" tone="pending" testID="import-stale">
                  The choices changed. The preview below is the old one.
                </Text>
              ) : null}
            </HStack>
          </>
        ) : null}

        {preview && plan && !needsMapping ? (
          <>
            <PreviewCard
              preview={preview}
              plan={plan}
              options={options}
              review={review}
              accounts={data.accounts}
              dateOrderChosen={used.dayFirst !== null || used.mapping !== null}
              onLeaveOut={flow.leaveOut}
              onPutRowsBack={flow.putRowsBack}
            />
            <ParseErrorsCard preview={preview} review={review} onChange={flow.setReview} />
            <DuplicateReviewCard
              preview={preview}
              review={review}
              accounts={data.accounts}
              transactions={data.transactions}
              onDecide={flow.decide}
              onAskMerge={flow.askMerge}
              onMergeCopy={flow.setMergeCopy}
            />
            {plan.blockers.length > 0 ? (
              <Card tone="sunken">
                <VStack gap="xs" testID="import-blockers">
                  <Text variant="label" tone="muted">
                    Before you can import
                  </Text>
                  {plan.blockers.map((b) => (
                    <Text key={b} variant="caption" tone="pending">
                      {b}
                    </Text>
                  ))}
                </VStack>
              </Card>
            ) : null}
            <HStack gap="sm">
              <Button
                label={
                  rowsToSave > 0
                    ? `Import ${rowsToSave} ${rowsToSave === 1 ? 'row' : 'rows'}`
                    : plan.merged > 0
                      ? `Copy details to ${plan.merged} saved ${plan.merged === 1 ? 'transaction' : 'transactions'}`
                      : 'Nothing to import'
                }
                disabled={plan.blockers.length > 0 || (working && busy !== 'save')}
                loading={busy === 'save'}
                onPress={() => void flow.save()}
                testID="import-confirm"
              />
              <Button label="Cancel" variant="ghost" onPress={flow.reset} testID="import-cancel" />
            </HStack>
          </>
        ) : null}
      </>
    );
  };

  return (
    <Screen title="Import a statement" back="/accounts" width="narrow" testID="screen-import">
      <SegmentedControl
        options={TABS}
        value={tab}
        onChange={setTab}
        accessibilityLabel="Import a file, see earlier imports or saved file layouts"
      />
      {tab === 'layouts' ? (
        <SavedLayouts />
      ) : tab === 'history' ? (
        <>
          <HStack gap="sm" align="center" justify="space-between" wrap>
            <Text variant="caption" tone="muted">
              Imports that were saved, undone or could not be read.
            </Text>
            <Button
              label="Stored statements"
              icon="paperclip"
              size="sm"
              variant="ghost"
              onPress={() => router.push('/vault')}
              testID="import-open-vault"
            />
          </HStack>
          <ImportHistory />
        </>
      ) : (
        <>
          <Text variant="label" tone="muted">
            For Monefy history, Venmo, India NRE and NRO statements, or any bank without a
            connector. Nothing is saved until you press Import, and an import can be undone.
          </Text>
          {state.error ? (
            <Banner tone="danger" icon="triangle-alert">
              <Text variant="caption" testID="import-error">
                {state.error}
              </Text>
            </Banner>
          ) : null}
          {state.notice ? (
            <Banner tone="accent" icon="info">
              <Text variant="caption" testID="import-notice">
                {state.notice}
              </Text>
            </Banner>
          ) : null}
          {body()}
          <Section>
            <ListRow
              title="Venmo"
              subtitle="Who each payment went to, and what for"
              leading={<IconBadge icon="users" color="c2" />}
              onPress={() => setVenmoOpen(true)}
              showChevron
              testID="import-open-venmo"
            />
            <ListRow
              title="Orders"
              subtitle="Match Amazon and Target orders to card charges and split them by item"
              leading={<IconBadge icon="shopping-bag" color="c5" />}
              onPress={() => router.push('/orders')}
              showChevron
              testID="import-open-orders"
            />
          </Section>
          <VenmoSheet
            visible={venmoOpen}
            onClose={() => setVenmoOpen(false)}
            picking={busy === 'pick'}
            onChoose={() => void flow.pick().then((done) => done && setVenmoOpen(false))}
          />
        </>
      )}
    </Screen>
  );
}
