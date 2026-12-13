import { useRef, useState } from 'react';
import type { Receipt } from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { canSaveToBackend } from '../../data/backend/sync';
import {
  isUnreadReceipt,
  retryDoneText,
  retryReceiptRead,
  type RetryOutcome,
} from './receiptRetry';

/**
 * "Read again" for a receipt on the Worker that could not be read (Codex's
 * #71). Shown only when the receipt has no details at all; one tap sends one
 * request.
 */
export function ReceiptRetryButton({ receipt }: { receipt: Receipt }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RetryOutcome | null>(null);
  const [shownId, setShownId] = useState(receipt.id);
  const sending = useRef(false);
  if (shownId !== receipt.id) {
    setShownId(receipt.id);
    setOutcome(null);
  }

  if (!canSaveToBackend()) return null;
  if (!isUnreadReceipt(receipt) && outcome === null) return null;

  const retry = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setOutcome(null);
    try {
      const result = await retryReceiptRead(receipt.id);
      if (!result) return;
      haptic(result.kind === 'read' ? 'confirm' : 'reject');
      setOutcome(result);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <VStack gap="xs" testID="receipt-retry">
      {isUnreadReceipt(receipt) ? (
        <Button
          label="Read again"
          icon="refresh-cw"
          variant="secondary"
          size="sm"
          loading={busy}
          onPress={() => void retry()}
          testID="receipt-retry-button"
        />
      ) : null}
      {outcome ? (
        <Text
          variant="caption"
          tone={outcome.kind === 'read' ? 'muted' : 'danger'}
          testID={`receipt-retry-${outcome.kind}`}
        >
          {outcome.kind === 'read' ? retryDoneText(outcome.receipt) : outcome.text}
        </Text>
      ) : null}
    </VStack>
  );
}
