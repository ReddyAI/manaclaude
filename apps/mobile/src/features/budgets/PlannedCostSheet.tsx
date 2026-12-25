import { useState } from 'react';
import {
  formatMoney,
  formatShortDate,
  parseMoneyInput,
  toMajor,
  type CurrencyCode,
  type PlannedCost,
  type Transaction,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { AmountField, Form, SwitchRow } from '../../design/components/Form';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { haptic } from '../../design/haptics';
import { useSettings } from '../../data/settingsStore';
import { newId } from '../transactions/actions';
import { removePlannedCost, savePlannedCost } from './actions';

const NAME_MAX = 80;

interface Draft {
  name: string;
  amount: string;
  currency: CurrencyCode;
  date: string;
  paid: boolean;
}

/** Adds a one-off cost you know is coming, or changes one. */
export function PlannedCostSheet({
  cost,
  maybe,
  startOn,
  visible,
  onClose,
}: {
  /** null adds a new one. */
  cost: PlannedCost | null;
  /** A purchase that may have been it. */
  maybe: Transaction | null;
  /** The day a new one starts on, or empty. */
  startOn: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { primaryCurrency } = useSettings();
  const filled = (): Draft =>
    cost
      ? {
          name: cost.name,
          amount: String(toMajor(cost.amount, cost.currency)),
          currency: cost.currency,
          date: cost.date,
          paid: cost.paid ?? false,
        }
      : { name: '', amount: '', currency: primaryCurrency, date: startOn, paid: false };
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
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const name = draft.name.trim();
  const amount = parseMoneyInput(draft.amount, draft.currency);
  const problems = {
    name: name === '' ? 'Give it a name.' : undefined,
    amount: amount === null || amount <= 0 ? 'Enter an amount like 400 or 399.99' : undefined,
    date: draft.date === '' ? 'Pick the day you expect to pay it.' : undefined,
  };
  const wrong = Object.values(problems).some(Boolean);
  const save = () => {
    setTried(true);
    if (wrong || amount === null) return;
    haptic('confirm');
    savePlannedCost({
      id: cost?.id ?? newId('cost'),
      name,
      amount,
      currency: draft.currency,
      date: draft.date,
      ...(draft.paid ? { paid: true } : {}),
    });
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={cost ? cost.name : 'Add a planned cost'}
      footer={
        <SheetActions
          note={<FieldsToFix show={tried && wrong} />}
          aside={
            cost ? (
              <Button
                label="Delete"
                variant="danger"
                onPress={() => {
                  haptic('reject');
                  removePlannedCost(cost.id);
                  onClose();
                }}
                testID="planned-cost-delete"
              />
            ) : undefined
          }
        >
          <Button label="Save" onPress={save} fullWidth testID="planned-cost-save" />
        </SheetActions>
      }
      testID="planned-cost-sheet"
    >
      <Form>
        <TextField
          label="What for"
          value={draft.name}
          onChangeText={(value) => set({ name: value })}
          maxLength={NAME_MAX}
          placeholder="Flight home"
          error={tried ? problems.name : undefined}
          testID="planned-cost-name"
        />
        <AmountField
          label="About how much"
          value={draft.amount}
          onChangeText={(value) => set({ amount: value })}
          placeholder="0"
          currency={draft.currency}
          onCurrency={(currency) => set({ currency })}
          error={tried ? problems.amount : undefined}
          testID="planned-cost-amount"
        />
        <DateField
          label="When you pay it"
          value={draft.date}
          onChange={(date) => set({ date })}
          error={tried ? problems.date : undefined}
          testID="planned-cost-date"
        />
        {cost ? (
          <SwitchRow
            title="Paid"
            note={
              maybe && !draft.paid
                ? `Was it ${maybe.name}, ${formatMoney(Math.abs(maybe.amount), maybe.currency)} on ${formatShortDate(maybe.date)}?`
                : 'The money is no longer set aside: the purchase itself counts.'
            }
            noteTestID="planned-cost-paid-note"
            value={draft.paid}
            onValueChange={(paid) => set({ paid })}
            testID="planned-cost-paid"
          />
        ) : null}
      </Form>
    </BottomSheet>
  );
}
