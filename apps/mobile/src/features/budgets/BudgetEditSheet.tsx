import { useMemo, useState } from 'react';
import {
  parseMoneyInput,
  toMajor,
  type BudgetFlexType,
  type Category,
  type CategoryBudget,
  type CurrencyCode,
  type YearMonth,
} from '@manaclaude/shared';
import { Button } from '../../design/components/Button';
import { Chip, SegmentedControl, TextField } from '../../design/components/Controls';
import { BottomSheet } from '../../design/components/BottomSheet';
import { ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { SheetActions } from '../../design/components/SheetActions';
import { haptic } from '../../design/haptics';
import { removeBudget, saveBudget } from './actions';

export interface BudgetEditSheetProps {
  visible: boolean;
  onClose: () => void;
  month: YearMonth;
  /** The line being edited; null adds a new budget (pick a category from `choices`). */
  existing: CategoryBudget | null;
  /** Expense categories that have no budget this month. */
  choices: readonly Category[];
  /** A new budget for this category, so there is nothing to pick. */
  forCategory?: string;
  currency: CurrencyCode;
  flexMode: boolean;
  /** Its kind while nobody has said. */
  likelyType?: BudgetFlexType | null;
  defaultRollover: boolean;
  hasLaterMonths: boolean;
  categoryName: (id: string) => string;
}

/** Edit one category's monthly budget: amount, rollover, Flex type. Mount with a key per target. */
export function BudgetEditSheet({
  visible,
  onClose,
  month,
  existing,
  choices,
  forCategory,
  currency,
  flexMode,
  likelyType,
  defaultRollover,
  hasLaterMonths,
  categoryName,
}: BudgetEditSheetProps) {
  const cur = existing?.currency ?? currency;
  const [categoryId, setCategoryId] = useState<string | null>(
    existing?.categoryId ?? forCategory ?? null,
  );
  const [text, setText] = useState(existing ? String(toMajor(existing.amount, cur)) : '');
  const [rollover, setRollover] = useState(existing?.rollover ?? defaultRollover);
  const [flexType, setFlexType] = useState<BudgetFlexType>(
    existing?.flexType ?? likelyType ?? 'flexible',
  );
  const [later, setLater] = useState(false);

  const parsed = useMemo(
    () => (text.trim() === '' ? null : parseMoneyInput(text, cur)),
    [text, cur],
  );
  const invalid = text.trim() !== '' && (parsed === null || parsed < 0);
  const canSave = categoryId !== null && parsed !== null && parsed >= 0;

  const save = () => {
    if (!categoryId || parsed === null) return;
    saveBudget({
      categoryId,
      month,
      amount: parsed,
      currency: cur,
      rollover,
      flexType: flexMode ? flexType : (existing?.flexType ?? null),
      applyToLaterMonths: later,
    });
    haptic('confirm');
    onClose();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={
        existing || forCategory
          ? categoryName(existing?.categoryId ?? forCategory!)
          : 'Add a budget'
      }
      footer={
        <SheetActions
          aside={
            existing ? (
              <Button
                label="Remove"
                variant="danger"
                onPress={() => {
                  removeBudget(month, existing.categoryId);
                  haptic('reject');
                  onClose();
                }}
                testID="budget-remove"
              />
            ) : null
          }
        >
          <Button label="Save" onPress={save} disabled={!canSave} fullWidth testID="budget-save" />
        </SheetActions>
      }
      testID="budget-edit-sheet"
    >
      <Form>
        {existing || forCategory ? null : (
          <FormGroup label="Category">
            <ChipSet>
              {choices.map((c) => (
                <Chip
                  key={c.id}
                  label={c.name}
                  selected={categoryId === c.id}
                  onPress={() => setCategoryId(c.id)}
                />
              ))}
            </ChipSet>
          </FormGroup>
        )}
        <TextField
          label={`Budget for the month (${cur})`}
          value={text}
          onChangeText={setText}
          keyboardType="decimal-pad"
          placeholder="0"
          error={invalid ? 'Enter an amount like 250 or 249.99' : undefined}
          testID="budget-amount-input"
        />
        <SwitchRow
          title="Roll over"
          note="Carry what is left (or overspent) into next month"
          value={rollover}
          onValueChange={setRollover}
          testID="budget-rollover-switch"
        />
        {flexMode ? (
          <FormGroup label="Flex type">
            <SegmentedControl
              accessibilityLabel="Flex type"
              value={flexType}
              onChange={setFlexType}
              options={[
                { value: 'fixed', label: 'Fixed' },
                { value: 'flexible', label: 'Flexible' },
                { value: 'non_monthly', label: 'Non-monthly' },
              ]}
            />
          </FormGroup>
        ) : null}
        {hasLaterMonths && existing ? (
          <SwitchRow
            title="Apply to later months too"
            value={later}
            onValueChange={setLater}
            accessibilityLabel="Apply to later months"
          />
        ) : null}
      </Form>
    </BottomSheet>
  );
}
