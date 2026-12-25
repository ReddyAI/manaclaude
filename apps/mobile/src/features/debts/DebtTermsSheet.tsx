import { useState } from 'react';
import { formatMoney, parseMoneyInput, toMajor, type DebtTerms } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { Form, SwitchRow } from '../../design/components/Form';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import type { Debt } from '../../data/debts';
import { setDebtTerms } from './actions';
import { rateText } from './debtText';

interface Draft {
  day: string;
  minimum: string;
  rate: string;
  paidInFull: boolean;
  autopay: boolean;
}

const RATE = /^\d{1,3}(\.\d{1,4})?$/;

/** What the bank says itself, for the fields you leave empty. */
function bankText({ account }: Debt): string {
  const { nextPaymentDue, minimumPayment, interestRate } = account;
  const known = [
    nextPaymentDue ? `due on day ${Number(nextPaymentDue.slice(8))}` : null,
    minimumPayment ? `at least ${formatMoney(minimumPayment, account.currency)}` : null,
    interestRate ? `${rateText(Number(interestRate))} interest` : null,
  ].filter((x) => x !== null);
  if (known.length === 0) return "Your bank doesn't send these. They are on your statement.";
  return `Your bank says: ${known.join(', ')}. What you leave empty follows it.`;
}

/** When a card or loan has to be paid, the least it takes and what it costs. */
export function DebtTermsSheet({
  debt,
  visible,
  onClose,
}: {
  debt: Debt;
  visible: boolean;
  onClose: () => void;
}) {
  const { account, terms } = debt;
  const card = account.type === 'credit_card';
  const filled = (): Draft => ({
    day: terms.dueDay === undefined ? '' : String(terms.dueDay),
    minimum: terms.minimum === undefined ? '' : String(toMajor(terms.minimum, account.currency)),
    rate: terms.interestRate ?? '',
    paidInFull: terms.paidInFull ?? false,
    autopay: terms.autopay ?? false,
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
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const day = draft.day.trim();
  const dueDay = Number(day);
  const dayWrong = day !== '' && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31);
  const least = draft.minimum.trim();
  const minimum = least === '' ? null : parseMoneyInput(least, account.currency);
  const minimumWrong = least !== '' && (minimum === null || minimum < 0);
  const rate = draft.rate.trim().replace('%', '').trim();
  const rateWrong = rate !== '' && !RATE.test(rate);
  const wrong = dayWrong || minimumWrong || rateWrong;

  const save = () => {
    setTried(true);
    if (wrong) return;
    const next: DebtTerms = { autopay: draft.autopay };
    if (day !== '') next.dueDay = dueDay;
    if (minimum !== null) next.minimum = minimum;
    if (rate !== '') next.interestRate = rate;
    if (card) next.paidInFull = draft.paidInFull;
    haptic('confirm');
    setDebtTerms(account.id, next);
    onClose();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Paying ${account.name}`}
      footer={
        <SheetActions note={<FieldsToFix show={tried && wrong} />}>
          <Button label="Save" onPress={save} fullWidth testID="debt-save" />
        </SheetActions>
      }
      testID="debt-sheet"
    >
      <Form>
        <Text variant="body" tone="muted" testID="debt-bank">
          {bankText(debt)}
        </Text>
        <TextField
          label="Due on day of the month"
          value={draft.day}
          onChangeText={(value) => set({ day: value })}
          keyboardType="number-pad"
          placeholder={
            account.nextPaymentDue ? String(Number(account.nextPaymentDue.slice(8))) : '1 to 31'
          }
          error={dayWrong && tried ? 'Enter a day from 1 to 31' : undefined}
          testID="debt-day"
        />
        <TextField
          label={`Smallest payment (${account.currency})`}
          value={draft.minimum}
          onChangeText={(value) => set({ minimum: value })}
          keyboardType="decimal-pad"
          placeholder={
            account.minimumPayment ? String(toMajor(account.minimumPayment, account.currency)) : '0'
          }
          error={minimumWrong && tried ? 'Enter an amount like 35 or 35.50' : undefined}
          testID="debt-minimum"
        />
        <TextField
          label="Interest a year (%)"
          value={draft.rate}
          onChangeText={(value) => set({ rate: value })}
          keyboardType="decimal-pad"
          placeholder={account.interestRate ?? '0'}
          error={rateWrong && tried ? 'Enter a rate like 24.99' : undefined}
          testID="debt-rate"
        />
        {card ? (
          <SwitchRow
            title="I pay it in full each month"
            note="Then it costs no interest, and it stays out of the payoff plan."
            value={draft.paidInFull}
            onValueChange={(paidInFull) => set({ paidInFull })}
            testID="debt-in-full"
          />
        ) : null}
        <SwitchRow
          title="Paid automatically"
          note="No reminder before the day, only when no payment shows up after it."
          value={draft.autopay}
          onValueChange={(autopay) => set({ autopay })}
          testID="debt-autopay"
        />
      </Form>
    </BottomSheet>
  );
}
