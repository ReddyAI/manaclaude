import { useMemo, useState } from 'react';
import {
  dropSharingRule,
  NO_SHARING,
  putSharingRule,
  type Account,
  type Id,
  type SharingRule,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { ChipSet, Form, FormGroup } from '../../design/components/Form';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups, useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { newId } from '../transactions/actions';
import { changeSharing } from './actions';
import { draftOf, resolveShare, type ShareDraft } from './draft';
import { ruleReach } from './overview';
import { ShareFields, WHOLE } from './ShareFields';

/** Accounts money is spent from. */
const SPENT_FROM: readonly Account['type'][] = ['credit_card', 'checking', 'savings', 'cash'];

/**
 * A standing choice: everything from one shop, or on one card, is divided
 * like this. A new one is for the shop it is opened for, or asks which card.
 */
export function RuleSheet({
  rule,
  shop,
  visible,
  onClose,
}: {
  /** The one to change; null for a new one. */
  rule: SharingRule | null;
  /** The shop or bill a new one is for. Left out, it is for a card or an account. */
  shop?: string;
  visible: boolean;
  onClose: () => void;
}) {
  const data = useFinance();
  const lookups = useLookups();
  const today = useToday();
  const { sharing = NO_SHARING } = useSettings();
  const start = (): ShareDraft => {
    if (rule) return draftOf(rule.split);
    const people = [...lookups.shared.people.keys()];
    return { me: true, people: people.length === 1 ? people : [], by: 'equal', texts: {} };
  };
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ShareDraft>(start);
  const [accountId, setAccountId] = useState<Id | null>(null);
  const [since, setSince] = useState<string>(today);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(start());
      setAccountId(rule?.on === 'account' ? rule.match : null);
      setSince(rule?.since ?? today);
    }
  }
  const share = useMemo(
    () =>
      resolveShare(
        WHOLE,
        'USD',
        draft,
        (person: Id) => lookups.shared.people.get(person)?.name ?? 'Someone',
      ),
    [draft, lookups],
  );
  const taken = new Set(sharing.rules.filter((r) => r.on === 'account').map((r) => r.match));
  const accounts = data.accounts.filter(
    (a) => SPENT_FROM.includes(a.type) && !a.hidden && !taken.has(a.id),
  );
  const match = rule?.match ?? shop ?? accountId;
  const next: SharingRule | null =
    share.split && match
      ? {
          id: rule?.id ?? newId('share'),
          on: rule?.on ?? (shop ? 'shop' : 'account'),
          match,
          split: share.split,
          since,
        }
      : null;
  const reach = next ? ruleReach(next, data.transactions, lookups, sharing, today).length : 0;
  const what =
    rule?.on === 'account'
      ? (lookups.accountsById.get(rule.match)?.name ?? 'This account')
      : (rule?.match ?? shop);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={what ? `Always share ${what}` : 'Share a whole card'}
      footer={
        <SheetActions
          note={
            share.problem ? (
              <Text variant="caption" tone="danger" testID="share-rule-problem">
                {share.problem}
              </Text>
            ) : null
          }
          aside={
            rule ? (
              <Button
                label="Stop sharing"
                variant="secondary"
                onPress={() => {
                  haptic('tap');
                  changeSharing((s) => dropSharingRule(s, rule.id));
                  onClose();
                }}
                testID="share-rule-stop"
              />
            ) : null
          }
        >
          <Button
            label="Save"
            disabled={!next}
            onPress={() => {
              if (!next) return;
              haptic('confirm');
              changeSharing((s) => putSharingRule(s, next));
              onClose();
            }}
            fullWidth
            testID="share-rule-save"
          />
        </SheetActions>
      }
      testID="share-rule-sheet"
    >
      <Form>
        {what ? null : (
          <FormGroup
            label="Which card or account?"
            note="For a card or a joint account you use for shared costs only."
          >
            {accounts.length === 0 ? (
              <Text variant="body" tone="muted">
                Every account you spend from is shared already.
              </Text>
            ) : (
              <ChipSet>
                {accounts.map((a) => (
                  <Chip
                    key={a.id}
                    label={a.name}
                    selected={accountId === a.id}
                    onPress={() => setAccountId(a.id)}
                    testID={`share-rule-account-${a.id}`}
                  />
                ))}
              </ChipSet>
            )}
          </FormGroup>
        )}
        <ShareFields draft={draft} onChange={setDraft} share={share} />
        <DateField
          label="From"
          value={since}
          onChange={setSince}
          max={today}
          testID="share-rule-since"
        />
        {next ? (
          <Text variant="caption" tone="muted" testID="share-rule-reach">
            {reach === 0
              ? 'New purchases are divided as they come in. The ones divided before stay as they are.'
              : `${reach === 1 ? '1 purchase' : `${reach} purchases`} you already have and every new one are divided like this. The ones divided before stay as they are.`}
          </Text>
        ) : null}
      </Form>
    </BottomSheet>
  );
}
