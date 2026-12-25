import { useState } from 'react';
import { Linking, View } from 'react-native';
import {
  BILLED_BY,
  formatFullDate,
  parseDateWithFormat,
  type BillingNote,
  type RecurringItem,
  type Transaction,
} from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { ChipSet, Form, FormGroup } from '../../design/components/Form';
import { HStack, VStack } from '../../design/components/Layout';
import { Section } from '../../design/components/Section';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useOpened } from '../../design/useOpened';
import { useSettings } from '../../data/settingsStore';
import { DetailRow } from '../transactions/DetailRow';
import { noteBilling } from './actions';
import { BILLED_BY_LABEL, billedByOf, cancelSteps } from './billing';

const NOTE_MAX = 1000;
const LINK_MAX = 500;

/** Who takes the money, how to cancel there, and what you noted about it. */
export function BillingSection({
  item,
  latest,
}: {
  item: RecurringItem;
  latest: Transaction | undefined;
}) {
  const noted = useSettings().billingNotes?.[item.id] ?? {};
  const { by, guessed } = billedByOf(item, noted.billedBy, latest);
  const { steps, note } = cancelSteps(by, item.name);
  const [open, setOpen] = useState(item.decision === 'cancel');
  const [editing, setEditing] = useState(false);
  const opened = useOpened(editing);
  const link = noted.link;
  return (
    <>
      <Section
        title="How to cancel"
        expanded={open}
        onToggle={() => setOpen((v) => !v)}
        titleLabel={open ? 'Hide how to cancel' : 'Show how to cancel'}
        titleTestID="bill-cancel-toggle"
        testID="bill-cancel"
      >
        <DetailRow
          label="Billed by"
          value={`${BILLED_BY_LABEL[by]}${guessed && by !== 'company' ? ", by the bank's text" : ''}`}
          onPress={() => setEditing(true)}
          testID="bill-billed-by"
        />
        <View style={styles.steps}>
          {steps.map((step, i) => (
            <HStack key={step} gap="md" align="flex-start">
              <Text variant="label" tone="muted" numeric>
                {String(i + 1)}
              </Text>
              <Text variant="body" style={styles.step}>
                {step}
              </Text>
            </HStack>
          ))}
          {note ? (
            <Text variant="caption" tone="muted">
              {note}
            </Text>
          ) : null}
          {link ? (
            <HStack>
              <Button
                label="Open its page"
                icon="external-link"
                variant="secondary"
                size="sm"
                onPress={() => void Linking.openURL(link).catch(() => {})}
                testID="bill-open-link"
              />
            </HStack>
          ) : null}
        </View>
        {noted.note ? (
          <DetailRow label="Note" value={noted.note} onPress={() => setEditing(true)} />
        ) : null}
        <DetailRow
          label="Ends on"
          value={noted.endsOn ? formatFullDate(noted.endsOn) : null}
          empty="Add a trial's last day"
          onPress={() => setEditing(true)}
          testID="bill-ends-on"
        />
      </Section>
      {opened ? (
        <BillingSheet
          item={item}
          noted={noted}
          shownBy={by}
          visible={editing}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}

/** The note as it is kept: empty fields are left out. Null while one of them is wrong. */
export function checkBilling(draft: {
  billedBy: BillingNote['billedBy'];
  link: string;
  note: string;
  endsOn: string;
}): { note: BillingNote | null; link?: string; endsOn?: string } {
  let link = draft.link.trim();
  // Typed the way people say it: "streamflix.com/account".
  if (link && !/^[a-z]+:\/\//i.test(link)) link = `https://${link}`;
  const badLink = link !== '' && !/^https?:\/\/[^\s.]+\.\S+$/i.test(link);
  const badDate = draft.endsOn !== '' && !parseDateWithFormat(draft.endsOn, 'YYYY-MM-DD');
  if (badLink || badDate)
    return {
      note: null,
      ...(badLink ? { link: 'Enter a web address, like streamflix.com/account.' } : {}),
      ...(badDate ? { endsOn: 'Pick a date, or leave it empty.' } : {}),
    };
  const text = draft.note.trim();
  return {
    note: {
      ...(draft.billedBy ? { billedBy: draft.billedBy } : {}),
      ...(link ? { link } : {}),
      ...(text ? { note: text } : {}),
      ...(draft.endsOn ? { endsOn: draft.endsOn } : {}),
    },
  };
}

function BillingSheet({
  item,
  noted,
  shownBy,
  visible,
  onClose,
}: {
  item: RecurringItem;
  noted: BillingNote;
  /** Picked by you, or what the bank's text says. */
  shownBy: NonNullable<BillingNote['billedBy']>;
  visible: boolean;
  onClose: () => void;
}) {
  const filled = () => ({
    billedBy: noted.billedBy,
    link: noted.link ?? '',
    note: noted.note ?? '',
    endsOn: noted.endsOn ?? '',
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filled);
  const [tried, setTried] = useState(false);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setDraft(filled());
      setTried(false);
    }
  }
  const check = checkBilling(draft);
  const save = () => {
    setTried(true);
    if (!check.note) return;
    haptic('confirm');
    noteBilling(item.id, check.note);
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Who bills ${item.name}`}
      footer={
        <SheetActions note={<FieldsToFix show={tried && !check.note} />}>
          <Button label="Save" onPress={save} fullWidth testID="billing-save" />
        </SheetActions>
      }
      testID="billing-sheet"
    >
      <Form>
        <FormGroup
          label="Billed by"
          note="A plan bought inside an app is cancelled with the store that sold it."
        >
          <ChipSet>
            {BILLED_BY.map((by) => (
              <Chip
                key={by}
                label={BILLED_BY_LABEL[by]}
                selected={(draft.billedBy ?? shownBy) === by}
                onPress={() => setDraft((d) => ({ ...d, billedBy: by }))}
                testID={`billing-by-${by}`}
              />
            ))}
          </ChipSet>
        </FormGroup>
        <TextField
          label="Page to change or cancel it (optional)"
          value={draft.link}
          onChangeText={(link) => setDraft((d) => ({ ...d, link }))}
          maxLength={LINK_MAX}
          placeholder="streamflix.com/account"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          error={tried ? check.link : undefined}
          testID="billing-link"
        />
        <VStack gap="xs">
          <DateField
            label="A trial or plan ends on (optional)"
            value={draft.endsOn}
            onChange={(endsOn) => setDraft((d) => ({ ...d, endsOn }))}
            optional
            error={tried ? check.endsOn : undefined}
            testID="billing-ends-on"
          />
          <Text variant="caption" tone="muted">
            Home says so a week before, while there is time to cancel.
          </Text>
        </VStack>
        <TextField
          label="Note (optional)"
          value={draft.note}
          onChangeText={(note) => setDraft((d) => ({ ...d, note }))}
          maxLength={NOTE_MAX}
          placeholder="Under my work email"
          multiline
          testID="billing-note"
        />
      </Form>
    </BottomSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  steps: {
    gap: theme.space.sm,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  },
  step: { flex: 1 },
}));
