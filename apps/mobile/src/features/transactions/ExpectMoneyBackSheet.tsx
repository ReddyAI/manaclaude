import { useState } from 'react';
import { parseMoneyInput, whyNotBack, type Transaction } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { ChipSet, Form, FormGroup } from '../../design/components/Form';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups } from '../../data/selectors';
import { expectMoneyBack } from './actions';

const KINDS = [
  { kind: 'offer', label: 'Card offer' },
  { kind: 'refund', label: 'Refund' },
] as const;

/** Money that will come back for a purchase, such as a card offer you clipped. */
export function ExpectMoneyBackSheet({
  txn,
  visible,
  onClose,
}: {
  txn: Transaction;
  visible: boolean;
  onClose: () => void;
}) {
  const { moneyBack } = useLookups();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<'offer' | 'refund'>('offer');
  const [error, setError] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setText('');
      setKind('offer');
      setError(null);
    }
  }
  const save = () => {
    const amount = parseMoneyInput(text, txn.currency);
    const wrong =
      amount === null || amount <= 0
        ? 'Enter an amount like 10 or 10.50'
        : whyNotBack(txn, amount, txn.currency, moneyBack.byPurchase.get(txn.id) ?? [], true);
    setError(wrong);
    if (wrong !== null || amount === null) return;
    haptic('confirm');
    expectMoneyBack(txn, { amount, kind });
    onClose();
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Money back expected"
      footer={
        <SheetActions>
          <Button label="Save" onPress={save} fullWidth testID="expect-save" />
        </SheetActions>
      }
      testID="expect-sheet"
    >
      <Form>
        <Text variant="body" tone="muted">
          {`When it arrives, Passbook ties it to ${txn.name} by itself. Card offers take up to 30 days as a rule, and if it isn't there by then you get an alert.`}
        </Text>
        <TextField
          label={`Amount (${txn.currency})`}
          value={text}
          onChangeText={(value) => {
            setText(value);
            setError(null);
          }}
          keyboardType="decimal-pad"
          placeholder="10"
          error={error ?? undefined}
          testID="expect-amount"
        />
        <FormGroup label="What is it?">
          <ChipSet>
            {KINDS.map((k) => (
              <Chip
                key={k.kind}
                label={k.label}
                selected={kind === k.kind}
                onPress={() => setKind(k.kind)}
                testID={`expect-${k.kind}`}
              />
            ))}
          </ChipSet>
        </FormGroup>
      </Form>
    </BottomSheet>
  );
}
