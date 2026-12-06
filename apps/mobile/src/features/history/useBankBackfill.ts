import { useCallback, useRef, useState } from 'react';
import type { BankBackfillResponse, YearMonth } from '@manaclaude/shared';
import { errorText, isSuperseded } from '../../data/backend/client';
import { useBackendConfig } from '../../data/backend/config';
import { refreshDataset } from '../../data/backend/sync';
import { backfillErrorText, CHANGED_TEXT, isLostAnswer, UNSURE_TEXT } from './backfillModel';
import {
  commitBankMonth,
  errorCodeOf,
  errorStatusOf,
  historyStore,
  previewBankMonth,
} from './historyApi';

/** A refusal in plain words, with the Worker's own message as the fallback. */
function refusal(e: unknown, month: YearMonth): string {
  return backfillErrorText(errorStatusOf(e), errorCodeOf(e), errorText(e), month);
}

export type BackfillOutcome =
  | { kind: 'added'; added: number }
  | { kind: 'unsure'; text: string }
  | { kind: 'problem'; text: string; changed: boolean };

/**
 * Fetching one month: "Ask the bank" sends a preview (the provider is asked,
 * nothing is written). "Add" sends that preview's token; the Worker asks the
 * provider again and adds only the new rows if nothing changed.
 *
 * A token is sent once. After any answer to "Add" (saved, refused or lost)
 * the preview is dropped, and the only way on is a fresh preview: a lost
 * answer is checked by asking again, where rows already added show as saved.
 * One request at a time.
 */
export function useBankBackfill(accountId: string, month: YearMonth) {
  const config = useBackendConfig();
  const [preview, setPreview] = useState<BankBackfillResponse | null>(null);
  const [busy, setBusy] = useState<'ask' | 'add' | null>(null);
  const [outcome, setOutcome] = useState<BackfillOutcome | null>(null);
  const sending = useRef(false);
  const [shownScope, setShownScope] = useState(config.scope);
  if (shownScope !== config.scope) {
    setShownScope(config.scope);
    setPreview(null);
    setOutcome(null);
  }

  const ask = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy('ask');
    setPreview(null);
    setOutcome(null);
    try {
      setPreview(await previewBankMonth({ accountId, month }));
    } catch (e) {
      if (isSuperseded(e)) return;
      setOutcome({ kind: 'problem', text: refusal(e, month), changed: false });
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }, [accountId, month]);

  const add = useCallback(async () => {
    const shown = preview;
    if (!shown || sending.current) return;
    sending.current = true;
    setBusy('add');
    try {
      const r = await commitBankMonth({ accountId, month, previewToken: shown.previewToken });
      setPreview(null);
      setOutcome({ kind: 'added', added: r.added });
      void historyStore.load();
      void refreshDataset();
    } catch (e) {
      if (isSuperseded(e)) return;
      setPreview(null);
      const code = errorCodeOf(e);
      if (code === 'backfill_changed' || code === 'history_policy_changed') {
        setOutcome({ kind: 'problem', text: CHANGED_TEXT, changed: true });
        void historyStore.load();
        void refreshDataset();
      } else if (isLostAnswer(errorStatusOf(e), code)) {
        setOutcome({ kind: 'unsure', text: UNSURE_TEXT });
        void refreshDataset();
      } else {
        setOutcome({ kind: 'problem', text: refusal(e, month), changed: false });
      }
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }, [accountId, month, preview]);

  return { preview, busy, outcome, ask, add };
}
