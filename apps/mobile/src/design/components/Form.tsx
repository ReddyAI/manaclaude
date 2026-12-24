import type { ReactNode } from 'react';
import type { CurrencyCode } from '@manaclaude/shared';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { SegmentedControl, Switch, TextField, type TextFieldProps } from './Controls';
import { HStack, VStack } from './Layout';
import { Text } from './Text';

/** The fields of a sheet or a page, one group under the other. */
export function Form({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <VStack gap="lg" testID={testID}>
      {children}
    </VStack>
  );
}

/**
 * A control with no label of its own (chips, a segmented control) under its
 * label, and under that what it means or what is wrong with it. A `TextField`
 * has its own label and needs no group.
 */
export function FormGroup({
  label,
  note,
  noteTestID,
  error,
  children,
}: {
  label: string;
  note?: string | null;
  noteTestID?: string;
  error?: string | null;
  children?: ReactNode;
}) {
  return (
    <VStack gap="sm">
      <Text variant="label" tone="muted">
        {label}
      </Text>
      {children}
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}
      {note ? (
        <Text variant="caption" tone="muted" testID={noteTestID}>
          {note}
        </Text>
      ) : null}
    </VStack>
  );
}

/** Chips to pick from, on as many lines as they need. */
export function ChipSet({ children }: { children: ReactNode }) {
  return (
    <HStack gap="xs" wrap>
      {children}
    </HStack>
  );
}

const CURRENCIES: readonly CurrencyCode[] = ['USD', 'INR'];

/** An amount, with the switch for the currency it is in at the end of the field. */
export function AmountField({
  currency,
  onCurrency,
  currencyLabel = 'Currency',
  ...field
}: Omit<TextFieldProps, 'trailing' | 'keyboardType'> & {
  currency: CurrencyCode;
  onCurrency: (currency: CurrencyCode) => void;
  currencyLabel?: string;
}) {
  // Something already kept in a third currency can stay in it.
  const choices = CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES];
  return (
    <TextField
      {...field}
      keyboardType="decimal-pad"
      trailing={
        <View style={styles.currency(choices.length)}>
          <SegmentedControl
            accessibilityLabel={currencyLabel}
            value={currency}
            onChange={onCurrency}
            options={choices.map((c) => ({ value: c, label: c }))}
          />
        </View>
      }
    />
  );
}

/** A switch on the right of what it turns on, with a line that explains it. */
export function SwitchRow({
  title,
  note,
  noteTestID,
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel = title,
  testID,
}: {
  title: string;
  note?: string | null;
  noteTestID?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <HStack gap="lg" justify="space-between">
      <VStack gap="xxs" style={styles.words}>
        <Text variant="bodyStrong">{title}</Text>
        {note ? (
          <Text variant="caption" tone="muted" testID={noteTestID}>
            {note}
          </Text>
        ) : null}
      </VStack>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        accessibilityLabel={accessibilityLabel}
        testID={testID}
      />
    </HStack>
  );
}

const styles = StyleSheet.create((theme) => ({
  words: { flex: 1 },
  currency: (choices: number) => ({
    width: (theme.size.currencySwitchWidth / CURRENCIES.length) * choices,
  }),
}));
