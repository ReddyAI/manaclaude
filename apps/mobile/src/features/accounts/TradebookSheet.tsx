import { useRef, useState } from 'react';
import {
  formatMoney,
  formatShortDate,
  todayLocal,
  type ZerodhaTradebookPreview,
  type ZerodhaTradebookResult,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { isSuperseded } from '../../data/backend/client';
import { refreshDataset } from '../../data/backend/sync';
import type { PickedFile } from '../import/importApi';
import {
  commitTradebook,
  pickTradebookFile,
  previewTradebook,
  shouldPreviewAgain,
  tradebookCounts,
  tradebookErrorText,
} from './tradebook';

type Phase = 'pick' | 'previewing' | 'preview' | 'saving' | 'saved';

/**
 * Adds past Zerodha equity trades from a Zerodha Console tradebook CSV.
 * Nothing is added until the preview is confirmed. A lost answer or a
 * changed history leads to a new preview of the same file, never to a
 * second save by itself; trades the Worker already has count as duplicates.
 */
export function TradebookSheet({
  accountId,
  visible,
  onClose,
}: {
  accountId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('pick');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [preview, setPreview] = useState<ZerodhaTradebookPreview | null>(null);
  const [result, setResult] = useState<ZerodhaTradebookResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  const reset = () => {
    setPhase('pick');
    setFile(null);
    setPreview(null);
    setResult(null);
    setNotice(null);
    setProblem(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const runPreview = async (picked: PickedFile, note: string | null) => {
    setPhase('previewing');
    setProblem(null);
    setNotice(note);
    try {
      const res = await previewTradebook(accountId, picked);
      setPreview(res);
      setPhase('preview');
    } catch (e) {
      if (isSuperseded(e)) return;
      setPreview(null);
      setProblem(tradebookErrorText(e));
      setPhase('pick');
    }
  };

  const choose = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const picked = await pickTradebookFile();
      if (picked === null) return;
      if (typeof picked === 'string') {
        setProblem(picked);
        return;
      }
      setFile(picked);
      await runPreview(picked, null);
    } catch {
      setProblem('The file could not be opened on this device.');
    } finally {
      busy.current = false;
    }
  };

  const save = async () => {
    if (!file || !preview || busy.current) return;
    busy.current = true;
    setPhase('saving');
    setProblem(null);
    setNotice(null);
    try {
      const res = await commitTradebook(accountId, file, preview.previewToken);
      haptic('confirm');
      setResult(res);
      setPhase('saved');
      void refreshDataset();
    } catch (e) {
      if (isSuperseded(e)) return;
      if (shouldPreviewAgain(e)) {
        // The answer was lost, or the history changed: look again before anything is saved.
        await runPreview(
          file,
          'Your backend did not confirm the save, or its investment history changed, so the file was checked again. Trades it already has now count as already there.',
        );
        void refreshDataset();
      } else {
        haptic('reject');
        setProblem(tradebookErrorText(e));
        setPhase('preview');
      }
    } finally {
      busy.current = false;
    }
  };

  const refusal = problem ? (
    <Text variant="caption" tone="danger" testID="tradebook-problem">
      {problem}
    </Text>
  ) : null;
  const footer =
    phase === 'pick' || phase === 'previewing' ? (
      <SheetActions note={refusal}>
        <Button
          label="Choose tradebook CSV"
          icon="file-up"
          loading={phase === 'previewing'}
          onPress={() => void choose()}
          yours
          fullWidth
          testID="tradebook-choose"
        />
      </SheetActions>
    ) : phase === 'saved' ? (
      <SheetActions note={refusal}>
        <Button
          label="Done"
          variant="secondary"
          onPress={close}
          fullWidth
          testID="tradebook-done"
        />
      </SheetActions>
    ) : preview && preview.added > 0 ? (
      <SheetActions
        note={refusal}
        aside={
          <Button
            label="Other file"
            accessibilityLabel="Choose another file"
            variant="secondary"
            disabled={phase === 'saving'}
            onPress={reset}
            testID="tradebook-another"
          />
        }
      >
        <Button
          label={preview.added === 1 ? 'Add 1 trade' : `Add ${preview.added} trades`}
          loading={phase === 'saving'}
          onPress={() => void save()}
          fullWidth
          testID="tradebook-save"
        />
      </SheetActions>
    ) : (
      <SheetActions note={refusal}>
        <Button
          label="Choose another file"
          variant="secondary"
          onPress={reset}
          fullWidth
          testID="tradebook-another"
        />
      </SheetActions>
    );

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title="Import past Zerodha trades"
      footer={footer}
      testID="tradebook-sheet"
    >
      <VStack gap="md">
        {notice ? (
          <Text variant="body" tone="pending" testID="tradebook-notice">
            {notice}
          </Text>
        ) : null}
        {phase === 'pick' || phase === 'previewing' ? (
          <>
            <Text variant="body" testID="tradebook-intro">
              {`Kite only sends the day's trades. For days the app missed, download the equity tradebook CSV from Zerodha Console and choose it here. You see what would be added before anything is saved.`}
            </Text>
            <Text variant="caption" tone="muted">
              Up to 2 MB and 5,000 rows, NSE or BSE equity only. Amounts are gross, without
              brokerage charges. Your backend does not keep the file.
            </Text>
          </>
        ) : null}
        {(phase === 'preview' || phase === 'saving') && preview ? (
          <>
            <Text variant="bodyStrong" testID="tradebook-counts">
              {tradebookCounts(preview)}
            </Text>
            {preview.examples.length > 0 ? (
              <VStack gap="xxs" testID="tradebook-examples">
                {preview.examples.map((x, i) => (
                  <Text key={i} variant="caption" tone="muted" numeric>
                    {`${formatShortDate(x.date, todayLocal())} · ${x.type === 'sell' ? 'Sell' : x.type === 'buy' ? 'Buy' : x.type} ${x.quantity ?? ''} ${x.symbol} · ${formatMoney(Math.abs(x.amount), 'INR')}`}
                  </Text>
                ))}
              </VStack>
            ) : null}
            {preview.warnings.map((w, i) => (
              <Text key={i} variant="caption" tone="pending" testID="tradebook-warning">
                {w}
              </Text>
            ))}
            {preview.added === 0 ? (
              <Text variant="body" testID="tradebook-nothing">
                Your backend already has every trade in this file, so there is nothing to add.
              </Text>
            ) : (
              <Text variant="caption" tone="muted">
                Adding them rebuilds the cost basis of the shares they touch. Current holdings,
                balances and the daily Kite sync stay as they are.
              </Text>
            )}
          </>
        ) : null}
        {phase === 'saved' && result ? (
          <>
            <Text variant="body" tone="income" testID="tradebook-saved">
              {result.added === 1
                ? 'Added 1 trade.'
                : `Added ${result.added} trades. ${result.duplicates} were already there.`}
            </Text>
            {result.warnings.map((w, i) => (
              <Text key={i} variant="caption" tone="pending">
                {w}
              </Text>
            ))}
          </>
        ) : null}
      </VStack>
    </BottomSheet>
  );
}
