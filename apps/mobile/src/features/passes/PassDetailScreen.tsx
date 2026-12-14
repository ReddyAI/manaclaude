import { formatShortDate, passBalance, todayLocal, type Pass } from '@manaclaude/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { Button } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { CodeImage } from '../../design/components/CodeImage';
import { TextField } from '../../design/components/Controls';
import { Banner, EmptyState } from '../../design/components/Decor';
import { Divider, HStack, VStack } from '../../design/components/Layout';
import { ListRow } from '../../design/components/ListRow';
import { MoneyText } from '../../design/components/MoneyText';
import { Screen } from '../../design/components/Screen';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { errorText, isSuperseded } from '../../data/backend/client';
import { isBackendReady, useBackendConfig } from '../../data/backend/config';
import { BackAction } from '../planning/BackAction';
import { canEncodeCode128, code128Modules } from './code128';
import {
  bodyOf,
  checkEntry,
  expiryText,
  expiryTone,
  KIND_LABEL,
  LIMITS,
  newId,
  type EntryDraft,
  type EntryKind,
} from './passEdit';
import { PassSheet } from './PassSheet';
import { loadPasses, removePass, savePass, usePasses } from './passesStore';
import { encodeQr } from './qr';

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });
const TONE = { ok: 'muted', soon: 'pending', past: 'danger' } as const;

/** The code drawn for a scanner, and its text underneath for the cashier to type. */
function CodeCard({ pass }: { pass: Pass }) {
  if (!pass.code) return null;
  let image: ReactNode = null;
  if (pass.codeFormat === 'code128' && canEncodeCode128(pass.code)) {
    image = (
      <CodeImage
        kind="bars"
        modules={code128Modules(pass.code)}
        accessibilityLabel={`Barcode for ${pass.code}`}
        testID="pass-barcode"
      />
    );
  } else if (pass.codeFormat === 'qr') {
    const qr = encodeQr(pass.code);
    if (qr)
      image = (
        <CodeImage
          kind="matrix"
          modules={qr.modules}
          accessibilityLabel={`QR code for ${pass.code}`}
          testID="pass-qr"
        />
      );
  }
  return (
    <Card>
      <VStack gap="md" align="stretch">
        {image}
        <Text
          variant="headline"
          align="center"
          selectable
          style={styles.code}
          testID="pass-code-text"
        >
          {pass.code}
        </Text>
        {image ? (
          <Text variant="caption" tone="muted" align="center">
            Turn your screen brightness up if the scanner struggles.
          </Text>
        ) : null}
      </VStack>
    </Card>
  );
}

/**
 * /passes/<id>: one gift card or pass. Its code large for the cashier, what
 * is left on a gift card with every spend and top-up, and buttons to record
 * one, archive it, change it or delete it (a second tap confirms). Every
 * change saves the whole pass (PUT /v1/passes/:id); it shows at once, and a
 * refusal puts it back and says why.
 */
export function PassDetailScreen({ now }: { now?: Date } = {}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const config = useBackendConfig();
  const ready = isBackendReady(config);
  const { passes, loading, error } = usePasses();
  const pass = passes?.find((p) => p.id === id) ?? null;
  const today = todayLocal(now);
  const [editing, setEditing] = useState(false);
  const [entryKind, setEntryKind] = useState<EntryKind | null>(null);
  const [entryId, setEntryId] = useState('');
  const [entry, setEntry] = useState<EntryDraft>({ amount: '', date: today, note: '' });
  const [entryTried, setEntryTried] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const deleting = useRef(false);

  useEffect(() => {
    if (ready && passes === null) void loadPasses();
  }, [ready, passes, config.scope]);

  const placeholder = (
    <Screen
      title={pass?.name ?? 'Pass'}
      actions={<BackAction fallback="/passes" />}
      testID="screen-pass"
    >
      {!ready ? (
        <Card>
          <EmptyState
            icon="cloud-off"
            title="Set up the backend first"
            message="Gift cards and passes are saved on your backend. Set it up in Settings, Backend."
          />
        </Card>
      ) : error ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="pass-load-error">
            {error}
          </Text>
        </Banner>
      ) : loading || passes === null ? (
        <Text variant="caption" tone="muted">
          Loading...
        </Text>
      ) : (
        <Card>
          <EmptyState
            icon="ticket"
            title="This pass is gone"
            message="It may have been deleted."
            actionLabel="Back to passes"
            onAction={() => router.replace('/passes')}
            testID="pass-missing"
          />
        </Card>
      )}
    </Screen>
  );
  if (!ready || !pass) return placeholder;

  const balance = passBalance(pass);
  const currency = pass.currency ?? 'USD';

  /** Saves the pass with one change; the screen shows it at once. */
  const change = (next: Pass) => {
    setProblem(null);
    savePass(next.id, bodyOf(next)).catch((e: unknown) => {
      if (isSuperseded(e)) return;
      haptic('reject');
      setProblem(errorText(e));
    });
  };

  const openEntry = (kind: EntryKind) => {
    setEntryKind(kind);
    setEntryId(newId('ent'));
    setEntry({ amount: '', date: today, note: '' });
    setEntryTried(false);
    setConfirmDelete(false);
  };

  const entryCheck = entryKind ? checkEntry(entry, entryKind, pass, entryId) : null;
  const saveEntry = () => {
    setEntryTried(true);
    if (!entryCheck?.entry) return;
    haptic('confirm');
    change({ ...pass, entries: [...pass.entries, entryCheck.entry] });
    setEntryKind(null);
  };

  const remove = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (deleting.current) return;
    deleting.current = true;
    setProblem(null);
    removePass(pass.id)
      .then(() => {
        haptic('confirm');
        router.replace('/passes');
      })
      .catch((e: unknown) => {
        if (isSuperseded(e)) return;
        haptic('reject');
        setConfirmDelete(false);
        setProblem(errorText(e));
      })
      .finally(() => {
        deleting.current = false;
      });
  };

  const facts = [KIND_LABEL[pass.kind], pass.merchant].filter(Boolean).join(' · ');
  const entries = [...pass.entries].reverse();
  return (
    <Screen title={pass.name} actions={<BackAction fallback="/passes" />} testID="screen-pass">
      <VStack gap="xs">
        <Text variant="caption" tone="muted" testID="pass-facts">
          {pass.archived ? `${facts} · Archived` : facts}
        </Text>
        {pass.expiresOn ? (
          <Text
            variant="caption"
            tone={TONE[expiryTone(pass.expiresOn, today)]}
            testID="pass-expiry"
          >
            {expiryText(pass.expiresOn, today)}
          </Text>
        ) : null}
      </VStack>
      {problem ? (
        <Banner tone="danger" icon="triangle-alert">
          <Text variant="caption" testID="pass-problem">
            {`Not saved. ${problem}`}
          </Text>
        </Banner>
      ) : null}
      <CodeCard pass={pass} />

      {balance !== null ? (
        <Card>
          <VStack gap="md">
            <VStack gap="xxs">
              <Text variant="label" tone="muted">
                Left on the card
              </Text>
              <MoneyText amount={balance} currency={currency} size="large" testID="pass-left" />
            </VStack>
            {entryKind ? (
              <VStack gap="sm" testID="entry-form">
                <Text variant="bodyStrong">
                  {entryKind === 'spend' ? 'Record a spend' : 'Add money'}
                </Text>
                <TextField
                  label={`Amount (${currency})`}
                  value={entry.amount}
                  onChangeText={(amount) => setEntry((d) => ({ ...d, amount }))}
                  keyboardType="decimal-pad"
                  error={entryTried ? entryCheck?.problems.amount : undefined}
                  testID="entry-amount"
                />
                <TextField
                  label="Date (YYYY-MM-DD)"
                  value={entry.date}
                  onChangeText={(date) => setEntry((d) => ({ ...d, date }))}
                  autoCapitalize="none"
                  error={entryTried ? entryCheck?.problems.date : undefined}
                  testID="entry-date"
                />
                <TextField
                  label="Note (optional)"
                  value={entry.note}
                  onChangeText={(note) => setEntry((d) => ({ ...d, note }))}
                  maxLength={LIMITS.entryNote}
                  error={entryTried ? entryCheck?.problems.note : undefined}
                  testID="entry-note"
                />
                <HStack gap="sm">
                  <Button label="Save" size="sm" onPress={saveEntry} testID="entry-save" />
                  <Button
                    label="Cancel"
                    size="sm"
                    variant="ghost"
                    onPress={() => setEntryKind(null)}
                    testID="entry-cancel"
                  />
                </HStack>
              </VStack>
            ) : (
              <HStack gap="sm" wrap>
                <Button
                  label="Record a spend"
                  size="sm"
                  disabled={balance <= 0}
                  onPress={() => openEntry('spend')}
                  testID="pass-spend"
                />
                <Button
                  label="Add money"
                  icon="plus"
                  size="sm"
                  variant="secondary"
                  onPress={() => openEntry('add')}
                  testID="pass-add-money"
                />
              </HStack>
            )}
            {entries.length > 0 ? (
              <VStack gap="none">
                <Divider />
                {entries.map((e) => (
                  <ListRow
                    key={e.id}
                    title={e.note ?? (e.amount < 0 ? 'Spent' : 'Added')}
                    subtitle={formatShortDate(e.date, today)}
                    trailing={
                      <MoneyText
                        amount={e.amount}
                        currency={currency}
                        size="small"
                        colorize="flow"
                        format={{ sign: 'always' }}
                      />
                    }
                    testID={`entry-${e.id}`}
                  />
                ))}
                <ListRow
                  title="Starting balance"
                  trailing={
                    <MoneyText
                      amount={pass.startingBalance ?? 0}
                      currency={currency}
                      size="small"
                      tone="muted"
                    />
                  }
                />
              </VStack>
            ) : null}
          </VStack>
        </Card>
      ) : null}

      {pass.notes ? (
        <Card>
          <Text variant="body" testID="pass-notes-text">
            {pass.notes}
          </Text>
        </Card>
      ) : null}

      <VStack gap="sm">
        <Button
          label="Change details"
          variant="secondary"
          fullWidth
          onPress={() => setEditing(true)}
          testID="pass-edit"
        />
        <Button
          label={pass.archived ? 'Move back from the archive' : 'Archive'}
          icon="archive"
          variant="secondary"
          fullWidth
          onPress={() => {
            haptic('confirm');
            change({ ...pass, archived: !pass.archived });
          }}
          testID="pass-archive"
        />
        <Button
          label={confirmDelete ? 'Delete for good' : 'Delete'}
          variant="danger"
          fullWidth
          onPress={remove}
          testID="pass-delete"
        />
        {confirmDelete ? (
          <Text variant="caption" tone="muted" testID="pass-delete-confirm">
            Tap again to delete it and its history. Archive keeps it out of the way instead.
          </Text>
        ) : null}
      </VStack>
      <PassSheet pass={pass} visible={editing} onClose={() => setEditing(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create(() => ({
  code: { fontFamily: MONO },
}));
