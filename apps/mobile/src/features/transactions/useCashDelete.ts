import { useRef, useState } from 'react';
import type { Transaction } from '@manaclaude/shared';
import { haptic } from '../../design/haptics';
import { useBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { useFinanceSelector } from '../../data/store';
import { checkCashDeleted, deleteCashEntry, type CashDeleteOutcome } from './actions';
import { cashDeleteCheck } from './cashDelete';

export type CashDeleted = Extract<CashDeleteOutcome, { kind: 'deleted' }>;

/**
 * "Delete" on a transaction's detail, offered only for an entry the Worker can
 * delete (cashDelete.ts). Asks once more, then waits for the Worker. A refusal
 * is said in plain words; a deletion is reported to the detail sheet, which
 * shows how far the cash balance moved.
 */
export function useCashDelete(txn: Transaction | null, onDeleted: (outcome: CashDeleted) => void) {
  useBackendStatus();
  const accounts = useFinanceSelector((d) => d.accounts);
  const transferLinks = useFinanceSelector((d) => d.transferLinks);
  const id = txn?.id ?? null;
  const [shownId, setShownId] = useState(id);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<CashDeleteOutcome | null>(null);
  // Set at the moment of the tap: a second tap must not send a second delete.
  const sending = useRef(false);
  if (shownId !== id) {
    setShownId(id);
    setAsking(false);
    setMessage(null);
  }

  // Sample data is never sent; the entry must be this backend's.
  const check =
    txn && canSaveToBackend() ? cashDeleteCheck(txn, { accounts, transferLinks }) : null;

  const run = async (call: () => Promise<CashDeleteOutcome | null>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const outcome = await call();
      if (!outcome) return;
      if (outcome.kind === 'deleted') {
        haptic('confirm');
        onDeleted(outcome);
      } else {
        haptic('reject');
        setMessage(outcome);
        setAsking(false);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return {
    offer: check?.offer ?? false,
    /** What to undo first, for a cash entry that can't be deleted as it is. */
    todo: check && !check.offer ? check.todo : null,
    asking,
    busy,
    /** Why it was not deleted. Null until the Worker said no. */
    refusal: message?.kind === 'refused' ? message.text : null,
    /** The answer was lost: only looking again can tell. */
    unsure: message?.kind === 'unsure' ? message.text : null,
    ask: () => {
      setMessage(null);
      setAsking(true);
    },
    keep: () => setAsking(false),
    confirm: () => {
      if (id) void run(() => deleteCashEntry(id));
    },
    checkAgain: () => {
      if (id) void run(() => checkCashDeleted(id));
    },
  };
}
