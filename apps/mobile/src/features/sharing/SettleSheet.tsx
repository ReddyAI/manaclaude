import { useState } from 'react';
import {
  parseMoneyInput,
  type CurrencyCode,
  type PersonAccount,
  type Tag,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { SegmentedControl } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { AmountField, Form } from '../../design/components/Form';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { amountText } from '../transactions/edit';
import { settleInCash } from './actions';
import { openAmounts } from './owes';

/** Cash that changed hands. Payments through a bank or an app come in by themselves. */
export function SettleSheet({
  person,
  account,
  visible,
  onClose,
}: {
  person: Tag;
  account: PersonAccount | undefined;
  visible: boolean;
  onClose: () => void;
}) {
  const today = useToday();
  const { primaryCurrency } = useSettings();
  const [first] = openAmounts(account);
  const [open, setOpen] = useState(false);
  const [paid, setPaid] = useState<'they' | 'me'>('they');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(primaryCurrency);
  const [date, setDate] = useState<string>(today);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setPaid(first && first.amount < 0 ? 'me' : 'they');
      setAmount(first ? amountText(first.amount, first.currency) : '');
      setCurrency(first?.currency ?? primaryCurrency);
      setDate(today);
      setTried(false);
      setError(null);
    }
  }
  const size = amount.trim() ? parseMoneyInput(amount, currency) : null;
  const wrong = size === null || size <= 0 ? 'Type the amount, such as 25 or 12.50.' : undefined;
  const save = () => {
    setTried(true);
    if (wrong || size === null) return;
    const problem = settleInCash(person, paid === 'they' ? size : -size, currency, date);
    if (problem) {
      haptic('reject');
      setError(problem);
      return;
    }
    haptic('confirm');
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Settle up in cash"
      footer={
        <SheetActions
          note={
            error ? (
              <Text variant="caption" tone="danger" testID="settle-problem">
                {error}
              </Text>
            ) : (
              <FieldsToFix show={tried && !!wrong} />
            )
          }
        >
          <Button label="Save" onPress={save} fullWidth testID="settle-save" />
        </SheetActions>
      }
      testID="settle-sheet"
    >
      <Form>
        <SegmentedControl
          accessibilityLabel="Who paid"
          value={paid}
          onChange={setPaid}
          options={[
            { value: 'they', label: `${person.name} paid you` },
            { value: 'me', label: `You paid ${person.name}` },
          ]}
        />
        <AmountField
          label="Amount"
          value={amount}
          onChangeText={(text) => {
            setAmount(text);
            setError(null);
          }}
          currency={currency}
          onCurrency={setCurrency}
          error={tried ? wrong : undefined}
          testID="settle-amount"
        />
        <DateField label="Date" value={date} onChange={setDate} max={today} testID="settle-date" />
        <Text variant="caption" tone="muted">
          {
            "It goes in your cash account. Zelle, Venmo and bank transfers don't need this: they come in with your bank's transactions."
          }
        </Text>
      </Form>
    </BottomSheet>
  );
}
