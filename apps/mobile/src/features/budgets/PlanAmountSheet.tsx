import { useState } from 'react';
import { parseMoneyInput, toMajor, type CurrencyCode, type Money } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { AmountField, Form } from '../../design/components/Form';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';

/** One amount of the spending plan: what comes in, or what you put away. */
export function PlanAmountSheet({
  visible,
  onClose,
  title,
  note,
  label,
  amount,
  currency: usual,
  fixedCurrency = false,
  onSave,
  clear,
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  /** What the plan goes by without it. */
  note: string;
  label: string;
  /** What is set now. */
  amount: Money | null;
  /** For a new amount. */
  currency: CurrencyCode;
  fixedCurrency?: boolean;
  onSave: (amount: Money) => void;
  /** Goes back to having none. */
  clear?: { label: string; onPress: () => void };
  testID: string;
}) {
  const filled = () => ({
    text: amount ? String(toMajor(amount.amount, amount.currency)) : '',
    currency: amount?.currency ?? usual,
  });
  const [open, setOpen] = useState(false);
  const [{ text, currency }, setDraft] = useState(filled);
  if (visible !== open) {
    setOpen(visible);
    if (visible) setDraft(filled());
  }
  const parsed = text.trim() === '' ? null : parseMoneyInput(text, currency);
  const valid = parsed !== null && parsed >= 0;
  const field = {
    value: text,
    onChangeText: (value: string) => setDraft((d) => ({ ...d, text: value })),
    placeholder: '0',
    error: text.trim() !== '' && !valid ? 'Enter an amount like 1500 or 1499.50' : undefined,
    testID: `${testID}-input`,
  };
  const done = (act: () => void) => () => {
    act();
    haptic('confirm');
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      footer={
        <SheetActions
          aside={
            clear ? (
              <Button
                label={clear.label}
                variant="secondary"
                onPress={done(clear.onPress)}
                testID={`${testID}-clear`}
              />
            ) : undefined
          }
        >
          <Button
            label="Save"
            onPress={done(() => onSave({ amount: parsed ?? 0, currency }))}
            disabled={!valid}
            fullWidth
            testID={`${testID}-save`}
          />
        </SheetActions>
      }
      testID={testID}
    >
      <Form>
        <Text variant="body" tone="muted" testID={`${testID}-note`}>
          {note}
        </Text>
        {fixedCurrency ? (
          <TextField {...field} label={`${label} (${currency})`} keyboardType="decimal-pad" />
        ) : (
          <AmountField
            {...field}
            label={label}
            currency={currency}
            onCurrency={(c) => setDraft((d) => ({ ...d, currency: c }))}
          />
        )}
      </Form>
    </BottomSheet>
  );
}
