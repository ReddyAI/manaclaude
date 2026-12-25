import { useMemo, useState } from 'react';
import { parseMoneyInput, type CurrencyCode, type Id, type Tag } from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button } from '../../design/components/Button';
import { TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { IconBadge } from '../../design/components/Decor';
import { AmountField, Form } from '../../design/components/Form';
import { VStack } from '../../design/components/Layout';
import { FieldsToFix, SheetActions, SheetRows } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useToday } from '../../data/selectors';
import { useSettings } from '../../data/settingsStore';
import { useFinanceSelector } from '../../data/store';
import { CategoryPicker } from '../transactions/CategoryPicker';
import { DetailRow } from '../transactions/DetailRow';
import { NAME_MAX } from '../transactions/edit';
import { addTheirPurchase } from './actions';

/** Something they paid for that is partly yours: your part is spending, and comes off what they owe. */
export function TheyPaidSheet({
  person,
  visible,
  onClose,
}: {
  person: Tag;
  visible: boolean;
  onClose: () => void;
}) {
  const today = useToday();
  const { primaryCurrency } = useSettings();
  const categories = useFinanceSelector((d) => d.categories);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(primaryCurrency);
  const [categoryId, setCategoryId] = useState<Id | null>(null);
  const [date, setDate] = useState<string>(today);
  const [picking, setPicking] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setName('');
      setAmount('');
      setCurrency(primaryCurrency);
      setCategoryId(null);
      setDate(today);
      setPicking(false);
      setTried(false);
      setError(null);
    }
  }
  const category = useMemo(
    () => categories.find((c) => c.id === categoryId),
    [categories, categoryId],
  );
  const size = amount.trim() ? parseMoneyInput(amount, currency) : null;
  const wrong = size === null || size <= 0 ? 'Type your part, such as 25 or 12.50.' : undefined;
  const save = () => {
    setTried(true);
    if (wrong || size === null || !category) return;
    const problem = addTheirPurchase(person, {
      name,
      mine: size,
      currency,
      categoryId: category.id,
      date,
    });
    if (problem) {
      haptic('reject');
      setError(problem);
      return;
    }
    haptic('confirm');
    onClose();
  };
  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={onClose}
        title={`${person.name} paid for something`}
        footer={
          <SheetActions
            note={
              error ? (
                <Text variant="caption" tone="danger" testID="they-paid-problem">
                  {error}
                </Text>
              ) : (
                <FieldsToFix show={tried && (!!wrong || !category)} />
              )
            }
          >
            <Button label="Add" onPress={save} fullWidth testID="they-paid-save" />
          </SheetActions>
        }
        testID="they-paid-sheet"
      >
        <Form>
          <TextField
            label="What was it?"
            placeholder="Dinner, movie tickets"
            value={name}
            onChangeText={setName}
            maxLength={NAME_MAX}
            testID="they-paid-name"
          />
          <AmountField
            label="Your part"
            value={amount}
            onChangeText={(text) => {
              setAmount(text);
              setError(null);
            }}
            currency={currency}
            onCurrency={setCurrency}
            error={tried ? wrong : undefined}
            testID="they-paid-amount"
          />
          <VStack gap="xs">
            <SheetRows>
              <DetailRow
                label="Category"
                value={category?.name ?? null}
                empty="Pick a category"
                leading={
                  category ? (
                    <IconBadge icon={category.icon} color={category.color} size="sm" />
                  ) : undefined
                }
                onPress={() => setPicking(true)}
                testID="they-paid-category"
              />
            </SheetRows>
            {tried && !category ? (
              <Text variant="caption" tone="danger">
                Pick a category.
              </Text>
            ) : null}
          </VStack>
          <DateField
            label="Date"
            value={date}
            onChange={setDate}
            max={today}
            testID="they-paid-date"
          />
          <Text variant="caption" tone="muted">
            {`Your part counts as your spending and comes off what ${person.name} owes you. Your cash account shows it as paid and paid back, so its balance stays the same.`}
          </Text>
        </Form>
      </BottomSheet>
      <CategoryPicker
        visible={visible && picking}
        onClose={() => setPicking(false)}
        kinds={['expense']}
        selectedId={categoryId}
        onPick={(c) => {
          setCategoryId(c.id);
          setPicking(false);
        }}
      />
    </>
  );
}
