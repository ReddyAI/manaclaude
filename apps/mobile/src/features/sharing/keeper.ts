import {
  isPersonTag,
  NO_SHARING,
  paybackFrom,
  sharesToMake,
  stopWaiting,
  todayLocal,
} from '@manaclaude/shared';
import { isBackendReady } from '../../data/backend/config';
import { getBackendStatus } from '../../data/backend/status';
import { canSaveToBackend } from '../../data/backend/sync';
import { buildLookups } from '../../data/selectors';
import { getSettings } from '../../data/settingsStore';
import { getFinance } from '../../data/store';
import { changeSharing, putOnAccount, sharePurchase } from './actions';
import { tried } from './tried';

/**
 * Does what you already decided: divides new purchases that are always
 * shared, and pending ones you shared once they post, and puts payments from
 * people whose name it knows on their account. Everything else is a question
 * in the review queue.
 *
 * It takes one step at a time and is asked again after each change to the
 * data, so every step sees what the one before it left. A step that did not
 * work is not tried again until the app is opened anew, or until you say what
 * the entry is for.
 */

/** Your own data has arrived in this session; on a saved copy it would act on old news. */
function isFresh(): boolean {
  if (!isBackendReady()) return true;
  const { fromCache, loading } = getBackendStatus();
  return canSaveToBackend() && !fromCache && !loading;
}

/** The next thing to do, done. False when there is nothing left. */
export function keepSharing(): boolean {
  const { sharing = NO_SHARING, moneyPolicies, cardRewards } = getSettings();
  const data = getFinance();
  if (!data.tags.some((t) => isPersonTag(t.id)) || !isFresh()) return false;
  const lookups = buildLookups(data, moneyPolicies, cardRewards);

  const { shares, done } = sharesToMake(
    data.transactions,
    sharing,
    lookups.shared,
    lookups.treatment,
    todayLocal(),
  );
  if (done.length > 0) {
    changeSharing((s) => stopWaiting(s, done));
    return true;
  }
  for (const { txn, split } of shares) {
    if (tried.has(txn.id)) continue;
    tried.add(txn.id);
    if (sharePurchase(txn.id, split, false) === null) return true;
  }
  for (const txn of data.transactions) {
    if (tried.has(txn.id)) continue;
    const payback = paybackFrom(txn, lookups.shared, sharing);
    if (!payback?.sure) continue;
    tried.add(txn.id);
    putOnAccount(txn.id, payback.person, false);
    return true;
  }
  return false;
}

/** Tests: as in a newly opened app. */
export function resetKeeperForTests(): void {
  tried.clear();
}
