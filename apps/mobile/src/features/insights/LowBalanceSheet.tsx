import { parseMoneyInput, toMajor, type Account } from '@manaclaude/shared';
import { useState } from 'react';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { Form } from '../../design/components/Form';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useSettings } from '../../data/settingsStore';
import { setLowBalance } from './actions';

/** From which balance down an account is worth a line on Home. */
export function LowBalanceSheet({
  account,
  onClose,
}: {
  /** null while the sheet is closed. */
  account: Account | null;
  onClose: () => void;
}) {
  const saved = useSettings().lowBalances ?? {};
  const [shown, setShown] = useState<Account | null>(null);
  const [text, setText] = useState('');
  if (account && account.id !== shown?.id) {
    const limit = saved[account.id];
    setShown(account);
    setText(limit === undefined ? '' : String(toMajor(limit, account.currency)));
  }
  if (!account && shown) setShown(null);
  const about = account ?? shown;
  const amount = about ? parseMoneyInput(text, about.currency) : null;
  const valid = amount !== null && amount > 0;

  const done = (limit: number | null) => {
    if (about) setLowBalance(about.id, limit);
    haptic('confirm');
    onClose();
  };

  return (
    <BottomSheet
      visible={account !== null}
      onClose={onClose}
      title="Low balance"
      footer={
        <SheetActions
          aside={
            about && saved[about.id] !== undefined ? (
              <Button
                label="Turn off"
                variant="secondary"
                onPress={() => done(null)}
                testID="low-balance-off"
              />
            ) : undefined
          }
        >
          <Button
            label="Save"
            onPress={() => done(amount)}
            disabled={!valid}
            fullWidth
            testID="low-balance-save"
          />
        </SheetActions>
      }
      testID="low-balance-sheet"
    >
      <Form>
        <Text variant="body" tone="muted">
          {`Home says so when ${about?.name ?? 'the account'} holds less than this.`}
        </Text>
        <TextField
          label={`Lowest balance (${about?.currency ?? ''})`}
          value={text}
          onChangeText={setText}
          keyboardType="decimal-pad"
          placeholder="0"
          error={text.trim() !== '' && !valid ? 'Enter an amount like 200 or 199.50' : undefined}
          testID="low-balance-input"
        />
      </Form>
    </BottomSheet>
  );
}
