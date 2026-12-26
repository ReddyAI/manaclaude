import { useMemo, useState } from 'react';
import {
  dropSharingRule,
  formatMoney,
  NO_SHARING,
  putSharingRule,
  ruleFor,
  shopRule,
  type Id,
  type Transaction,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Form, SwitchRow } from '../../design/components/Form';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { newId } from '../transactions/actions';
import { changeShare, changeSharing } from './actions';
import { resolveShare, startDraft, type ShareDraft } from './draft';
import { ShareFields } from './ShareFields';
import { ruleReach } from './overview';

/**
 * Divides one purchase with other people: who it was for, how much each pays,
 * and whether everything from this shop is divided like that from now on. It
 * opens the way the last one was, so one tap is often all it takes.
 */
export function ShareSheet({
  txn,
  visible,
  onClose,
}: {
  /** The whole purchase, shared already or not. */
  txn: Transaction;
  visible: boolean;
  onClose: () => void;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const { sharing = NO_SHARING } = useSettings();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ShareDraft>(() => startDraft(txn, lookups, sharing));
  const [always, setAlways] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(startDraft(txn, lookups, sharing));
      setAlways(shopRule(sharing, txn.name, txn.date) !== null);
      setError(null);
    }
  }
  const share = useMemo(
    () =>
      resolveShare(
        txn.amount,
        txn.currency,
        draft,
        (person: Id) => lookups.shared.people.get(person)?.name ?? 'Someone',
      ),
    [txn, draft, lookups],
  );
  const spent = txn.amount < 0;
  const [first] = draft.people;
  const allForOne =
    !draft.me && draft.people.length === 1 && first
      ? (lookups.shared.people.get(first)?.name ?? 'someone')
      : null;
  const onCard = ruleFor(
    txn,
    sharing.rules.filter((r) => r.on === 'account'),
  );
  const isNew = !lookups.shared.purchases.has(txn.id);
  const canRepeat = spent && draft.people.length > 0 && !allForOne;
  /** Purchases there since this one that would be divided too. */
  const later = useMemo(() => {
    if (!always || !canRepeat || !share.split) return 0;
    return ruleReach(
      { id: '', on: 'shop', match: txn.name, split: share.split, since: txn.date },
      data.transactions,
      lookups,
      sharing,
      today,
    ).filter((t) => t.id !== txn.id).length;
  }, [always, canRepeat, share.split, txn, data.transactions, lookups, sharing, today]);

  const save = () => {
    const { split } = share;
    if (!split) return;
    const problem = changeShare(txn.id, split);
    if (problem) {
      haptic('reject');
      setError(problem);
      return;
    }
    const had = shopRule(sharing, txn.name, txn.date);
    if (canRepeat && always)
      changeSharing((s) =>
        putSharingRule(s, {
          id: newId('share'),
          on: 'shop',
          match: txn.name,
          split,
          since: had?.since ?? txn.date,
        }),
      );
    else if (had) changeSharing((s) => dropSharingRule(s, had.id));
    haptic('confirm');
    onClose();
  };
  const problem = error ?? share.problem;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Share ${formatMoney(Math.abs(txn.amount), txn.currency)}`}
      footer={
        <SheetActions
          note={
            problem ? (
              <Text variant="caption" tone="danger" testID="share-problem">
                {problem}
              </Text>
            ) : null
          }
        >
          <Button
            label={isNew ? 'Share' : 'Save'}
            icon={isNew ? 'users' : undefined}
            disabled={!share.split}
            onPress={save}
            fullWidth
            testID="share-confirm"
          />
        </SheetActions>
      }
      testID="share-sheet"
    >
      <Form>
        <ShareFields
          draft={draft}
          onChange={(next) => {
            setError(null);
            setDraft(next);
          }}
          share={share}
          money={txn}
        />
        {allForOne ? (
          <Text variant="body" tone="muted" testID="share-all-for-one">
            {spent
              ? `All of it goes on ${allForOne}'s account and isn't your spending. Use this for something you bought for them, and for money you paid them back.`
              : `All of it goes on ${allForOne}'s account and isn't your income.`}
          </Text>
        ) : null}
        {canRepeat ? (
          <SwitchRow
            title={`Always share ${txn.name}`}
            note={
              !always
                ? 'For rent, a bill or a shop you always split.'
                : later > 0
                  ? `This one, ${later === 1 ? '1 later purchase' : `${later} later purchases`} there and every new one are divided like this, by themselves.`
                  : 'This and every later purchase there is divided like this, by itself.'
            }
            noteTestID="share-always-note"
            value={always}
            onValueChange={setAlways}
            testID="share-always"
          />
        ) : null}
        {onCard && !always ? (
          <Text variant="caption" tone="muted" testID="share-on-card">
            {`Everything on ${lookups.accountsById.get(txn.accountId)?.name ?? 'this account'} is shared already. Change that under Shared costs.`}
          </Text>
        ) : null}
        {txn.pending ? (
          <Text variant="caption" tone="muted" testID="share-pending">
            {"The bank hasn't settled this one yet, so it is divided as soon as it posts."}
          </Text>
        ) : null}
      </Form>
    </BottomSheet>
  );
}
