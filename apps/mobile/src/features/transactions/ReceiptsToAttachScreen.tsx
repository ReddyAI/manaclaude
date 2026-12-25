import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatShortDate,
  type Receipt,
  type ReceiptMatch,
  type Transaction,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { Badge, TextField } from '../../design/components/Controls';
import { EmptyState } from '../../design/components/Decor';
import { HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Section } from '../../design/components/Section';
import { SheetActions, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { NeedsBackend } from '../backend/NeedsBackend';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { useBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { useRefreshControl } from '../../data/backend/useRefreshControl';
import { useLookups } from '../../data/selectors';
import { useFinance } from '../../data/store';
import { attachReceiptOnWorker, checkAttached, type AttachOutcome } from './actions';
import { pickReceiptImage, receiptSourcesAvailable, type ReceiptSource } from './receiptFiles';
import { ReceiptImage } from './ReceiptImage';
import { ReceiptRetryButton } from './ReceiptRetryButton';
import { ReceiptMatches, receiptMatchesFooter, useReceiptUpload } from './ReceiptMatches';
import { attachCandidates, receiptsToAttach, waitingReason } from './receiptInbox';
import { receiptCandidatesFor, withWorkerPicks } from './receiptCandidates';

/**
 * Receipts with no transaction, or whose match the Worker was not sure of
 * (including receipts left behind when their cash entry was deleted). Read
 * from the dataset. Opening one shows its photo (from this device, or read
 * from the Worker and not kept) and the transactions it could belong to;
 * picking one attaches it with POST /v1/receipts/:id/attach.
 */
export function ReceiptsToAttachScreen() {
  const ready = isBackendReady(useBackendConfig());
  useBackendStatus();
  const data = useFinance();
  const refreshControl = useRefreshControl();
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useMemo(() => receiptsToAttach(data), [data]);
  const live = ready && canSaveToBackend();
  const open = openId ? (data.receipts.find((r) => r.id === openId) ?? null) : null;
  const upload = useReceiptUpload();
  const [pickNote, setPickNote] = useState<string | null>(null);

  const addPhoto = async (source: ReceiptSource) => {
    setPickNote(null);
    const picked = await pickReceiptImage(source);
    if (picked.status === 'denied') setPickNote(picked.message);
    if (picked.status === 'picked') void upload.start(picked.uri);
  };

  return (
    <Screen
      title="Receipts to attach"
      back="/transactions"
      refreshControl={refreshControl}
      width="narrow"
      testID="screen-receipts-to-attach"
    >
      {!ready ? (
        <NeedsBackend why="Receipts are kept on your backend." />
      ) : !live ? (
        <Card>
          <EmptyState
            icon="receipt"
            title="Your data has not loaded yet"
            message="Pull down to load your data from your backend."
          />
        </Card>
      ) : null}
      {ready && live ? (
        <Section title="Add a receipt photo" padded>
          <VStack gap="sm">
            <Text variant="caption" tone="muted">
              Your backend reads it and looks for the purchase. When one is clear it is attached;
              otherwise you see the likely purchases and why. You can also share a photo to Passbook
              from your gallery.
            </Text>
            <HStack gap="sm" wrap>
              {receiptSourcesAvailable().map((source) => (
                <Button
                  key={source}
                  label={source === 'camera' ? 'Take a photo' : 'Choose a photo'}
                  icon={source === 'camera' ? 'camera' : 'receipt'}
                  size="sm"
                  variant="secondary"
                  disabled={upload.state.phase === 'sending'}
                  onPress={() => void addPhoto(source)}
                  yours
                  testID={`receipt-add-${source}`}
                />
              ))}
            </HStack>
            {pickNote ? (
              <Text variant="caption" tone="danger">
                {pickNote}
              </Text>
            ) : null}
          </VStack>
        </Section>
      ) : null}
      {!ready || !live ? null : list.length === 0 ? (
        <Card>
          <EmptyState
            icon="receipt"
            title="Nothing to attach"
            message="Receipts that have no transaction, or whose match needs checking, are listed here."
          />
        </Card>
      ) : (
        <Section
          title="Waiting for a purchase"
          note={String(list.length)}
          caption="Tap a receipt to see it and pick the purchase it belongs to."
        >
          {list.map((r) => (
            <ListRow
              key={r.id}
              title={r.merchant ?? 'Receipt'}
              subtitle={[r.date ? formatShortDate(r.date) : 'Date not read', waitingReason(r)]
                .filter(Boolean)
                .join(' · ')}
              trailing={
                <VStack align="flex-end" gap="xxs">
                  {r.total !== null && r.currency ? (
                    <MoneyText amount={r.total} currency={r.currency} size="small" />
                  ) : null}
                  {r.status === 'failed' ? <Badge label="Not read" tone="danger" /> : null}
                  {r.matchedTransactionId ? <Badge label="Check match" tone="pending" /> : null}
                </VStack>
              }
              onPress={() => setOpenId(r.id)}
              showChevron
              testID={`receipt-to-attach-${r.id}`}
            />
          ))}
        </Section>
      )}
      <AttachReceiptSheet receipt={open} onClose={() => setOpenId(null)} />
      <BottomSheet
        visible={upload.state.phase !== 'idle'}
        onClose={upload.reset}
        title="Receipt"
        footer={receiptMatchesFooter(upload.state, upload.reset)}
        testID="receipt-upload-sheet"
      >
        <ReceiptMatches state={upload.state} />
      </BottomSheet>
    </Screen>
  );
}

function AttachReceiptSheet({
  receipt,
  onClose,
}: {
  receipt: Receipt | null;
  onClose: () => void;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const [shownId, setShownId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Transaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<AttachOutcome | null>(null);
  const [attachedTo, setAttachedTo] = useState<string | null>(null);
  const sending = useRef(false);
  const id = receipt?.id ?? null;
  if (id !== shownId) {
    setShownId(id);
    setQuery('');
    setPicked(null);
    setOutcome(null);
    setAttachedTo(null);
  }

  // The Worker's own picks for this receipt, read when it opens; none on failure.
  const [picks, setPicks] = useState<{ id: string; matches: ReceiptMatch[] } | null>(null);
  useEffect(() => {
    if (!id || !canSaveToBackend()) return;
    let live = true;
    receiptCandidatesFor(id).then(
      (matches) => live && setPicks({ id, matches }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id]);
  const workerPicks = useMemo(() => (picks?.id === id ? picks.matches : []), [picks, id]);

  const candidates = useMemo(
    () =>
      receipt
        ? withWorkerPicks(
            attachCandidates(receipt, data.transactions, query),
            workerPicks,
            data.transactions,
            query.trim() !== '',
          )
        : [],
    [receipt, data.transactions, query, workerPicks],
  );

  const run = async (call: () => Promise<AttachOutcome | null>, name: string) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const result = await call();
      if (!result) return;
      setOutcome(result);
      if (result.kind === 'attached') {
        haptic('confirm');
        setAttachedTo(name);
      } else {
        haptic('reject');
        if (result.kind === 'refused') setPicked(null);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const unsure = outcome?.kind === 'unsure';
  // What went wrong stays above the buttons, or at the foot when there are none.
  const refusal =
    outcome && outcome.kind !== 'attached' ? (
      <Text variant="caption" tone="danger" testID={unsure ? 'attach-unsure' : 'attach-refused'}>
        {outcome.text}
      </Text>
    ) : null;
  const footer = attachedTo ? (
    <SheetActions>
      <Button label="Done" onPress={onClose} fullWidth testID="attach-done-button" />
    </SheetActions>
  ) : !receipt ? null : unsure && picked ? (
    <SheetActions note={refusal}>
      <Button
        label="Check again"
        variant="secondary"
        loading={busy}
        onPress={() => void run(() => checkAttached(receipt.id, picked.id), picked.name)}
        fullWidth
        testID="attach-check"
      />
    </SheetActions>
  ) : picked ? (
    <SheetActions
      note={
        <>
          {refusal}
          <Text variant="body" testID="attach-ask">
            {`Attach this receipt to "${picked.name}" on ${formatShortDate(picked.date)}?`}
          </Text>
        </>
      }
      aside={<Button label="Back" variant="secondary" onPress={() => setPicked(null)} />}
    >
      <Button
        label="Attach"
        loading={busy}
        onPress={() => void run(() => attachReceiptOnWorker(receipt.id, picked.id), picked.name)}
        fullWidth
        testID="attach-confirm"
      />
    </SheetActions>
  ) : (
    refusal
  );

  return (
    <BottomSheet
      visible={receipt !== null}
      onClose={onClose}
      title={receipt?.merchant ?? 'Receipt'}
      footer={footer}
      testID="attach-receipt-sheet"
    >
      {attachedTo ? (
        <Text variant="body" tone="income" testID="attach-done">
          {`Attached to "${attachedTo}".`}
        </Text>
      ) : receipt ? (
        <VStack gap="md">
          <ReceiptImage receipt={receipt} compact testID="attach-receipt-image" />
          <VStack gap="xxs">
            <Text variant="caption" tone="muted">
              {[
                receipt.date ? formatShortDate(receipt.date) : 'Date not read',
                waitingReason(receipt),
              ].join(' · ')}
            </Text>
            {receipt.total !== null && receipt.currency ? (
              <MoneyText amount={receipt.total} currency={receipt.currency} size="small" />
            ) : null}
          </VStack>
          <ReceiptRetryButton receipt={receipt} />

          {picked ? null : (
            <VStack gap="sm">
              <Text variant="label" tone="muted">
                Which purchase is it for?
              </Text>
              <TextField
                label="Search"
                value={query}
                onChangeText={setQuery}
                placeholder="Name of the purchase"
                testID="attach-search"
              />
              {candidates.length === 0 ? (
                <Text variant="caption" tone="muted" testID="attach-none">
                  No purchase without a receipt matches. Splits, linked transfers and purchases that
                  already have a receipt are not listed.
                </Text>
              ) : (
                <SheetRows>
                  {candidates.map((t) => (
                    <ListRow
                      key={t.id}
                      title={t.name}
                      subtitle={[
                        formatShortDate(t.date),
                        lookups.accountsById.get(t.accountId)?.name,
                        t.id === receipt.matchedTransactionId ? 'Attached now' : null,
                        query.trim() === ''
                          ? (() => {
                              const p = workerPicks.find((m) => m.transactionId === t.id);
                              return p ? `Likely: ${p.reason}` : null;
                            })()
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      trailing={<MoneyText amount={t.amount} currency={t.currency} size="small" />}
                      onPress={() => {
                        haptic('tap');
                        setOutcome(null);
                        setPicked(t);
                      }}
                      testID={`attach-candidate-${t.id}`}
                    />
                  ))}
                </SheetRows>
              )}
            </VStack>
          )}
        </VStack>
      ) : null}
    </BottomSheet>
  );
}
