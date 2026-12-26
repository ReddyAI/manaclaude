import {
  classifyAccountType,
  parseAmountText,
  todayLocal,
  type CurrencyCode,
  type ManualAccountRequest,
  type ManualAccountType,
} from '@manaclaude/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { useSettings } from '../../data/settingsStore';
import { Button } from '../../design/components/Button';
import { Chip, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { ChipSet, Form, FormGroup, SwitchRow } from '../../design/components/Form';
import { HStack, VStack } from '../../design/components/Layout';
import { Text } from '../../design/components/Text';
import { isLocalDate } from './importFlow';
import { ACCOUNT_TYPE_LABEL } from './labels';

/** What the form collects. The creation key is added when it is sent. */
export type ManualAccountDetails = Omit<ManualAccountRequest, 'idempotencyKey'>;

/** The types offered here. The Worker accepts more (crypto, property, vehicle); those are not statement accounts. */
const TYPES: readonly ManualAccountType[] = [
  'savings',
  'checking',
  'credit_card',
  'loan',
  'mortgage',
  'brokerage',
  'retirement',
  'other_asset',
  'other_liability',
];

/** Labels the app already uses for kinds of account, per type. */
const SUBTYPES: Partial<Record<ManualAccountType, readonly [value: string, label: string][]>> = {
  savings: [
    ['nre', 'NRE'],
    ['nro', 'NRO'],
    ['fcnr', 'FCNR'],
    ['fixed_deposit', 'Fixed deposit'],
    ['hysa', 'High-yield savings'],
  ],
  checking: [
    ['nre', 'NRE'],
    ['nro', 'NRO'],
  ],
  brokerage: [
    ['demat', 'Demat'],
    ['taxable', 'Taxable'],
  ],
  retirement: [
    ['401k', '401(k)'],
    ['roth_401k', 'Roth 401(k)'],
    ['ira', 'IRA'],
    ['roth_ira', 'Roth IRA'],
    ['ppf', 'PPF'],
    ['epf', 'EPF'],
    ['nps', 'NPS'],
  ],
  loan: [
    ['auto_loan', 'Auto loan'],
    ['student_loan', 'Student loan'],
    ['personal_loan', 'Personal loan'],
  ],
};

/** Noon UTC on the day given, so the calendar date reads the same in India and the US. */
const asOfFor = (date: string) => `${date}T12:00:00.000Z`;

/** What is typed so far. */
interface Draft {
  name: string;
  type: ManualAccountType;
  subtype: string | null;
  currency: CurrencyCode;
  known: boolean | null;
  balance: string;
  balanceDate: string;
  inNetWorth: boolean;
  hasOpening: boolean;
  opening: string;
  openingDate: string;
}

export interface NewAccountOptions {
  initialName?: string;
  /** The file's rows are in this currency, so the account must be too. */
  fixedCurrency?: CurrencyCode | null;
  /** The types offered, first one chosen. Statement accounts when left out. */
  types?: readonly ManualAccountType[];
}

/**
 * The state of the form for an account made by hand: what is typed, the first
 * thing to fix, and the request it makes. `NewAccountFields` shows the fields,
 * so a sheet can pin the button at its foot while the fields scroll.
 */
export function useNewAccountForm({
  initialName = '',
  fixedCurrency = null,
  types = TYPES,
}: NewAccountOptions = {}) {
  const { primaryCurrency } = useSettings();
  const fresh = (): Draft => ({
    name: initialName,
    type: types[0] ?? 'savings',
    subtype: null,
    currency: fixedCurrency ?? primaryCurrency,
    known: null,
    balance: '',
    balanceDate: todayLocal(),
    inNetWorth: true,
    hasOpening: false,
    opening: '',
    openingDate: '',
  });
  const [draft, setDraft] = useState<Draft>(fresh);
  const { name, type, subtype, currency, known, balance, balanceDate } = draft;
  const { inNetWorth, hasOpening, opening, openingDate } = draft;

  const liability = classifyAccountType(type) === 'liability';
  // Property and vehicles have a value rather than a balance.
  const valued = type === 'property' || type === 'vehicle';
  const amountLabel = liability ? 'Amount owed' : valued ? 'Value' : 'Balance';
  const parse = (text: string) => parseAmountText(text, currency);
  const balanceAmount = parse(balance);
  const openingAmount = parse(opening);

  const problems: string[] = [];
  if (!name.trim()) problems.push('Give the account a name.');
  if (known === null) problems.push('Say whether you know the balance today.');
  if (known) {
    if (balanceAmount === null)
      problems.push(`Enter the ${amountLabel.toLowerCase()} as a number.`);
    if (!isLocalDate(balanceDate)) problems.push('Pick the date of the balance.');
  }
  if (hasOpening) {
    if (openingAmount === null) problems.push('Enter the opening balance as a number.');
    if (!isLocalDate(openingDate)) problems.push('Pick the date of the opening balance.');
    else if (known && isLocalDate(balanceDate) && openingDate > balanceDate)
      problems.push("The opening date can't be after the date of today's balance.");
  }
  // The first thing to fix shows once something is filled in, not on an empty form.
  const started = name !== '' || known !== null || balance !== '' || hasOpening;

  /** The account as typed, or null while something is missing. */
  const details = (): ManualAccountDetails | null => {
    if (problems.length > 0 || known === null) return null;
    const result: ManualAccountDetails = {
      name: name.trim(),
      type,
      currency,
      currentBalance:
        known && balanceAmount !== null
          ? { amount: balanceAmount, asOf: asOfFor(balanceDate) }
          : null,
    };
    if (subtype) result.subtype = subtype;
    if (hasOpening && openingAmount !== null)
      result.openingBalance = { amount: openingAmount, date: openingDate };
    if (known && !inNetWorth) result.includeInNetWorth = false;
    return result;
  };

  return {
    draft,
    set: (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch })),
    reset: () => setDraft(fresh()),
    types,
    fixedCurrency,
    liability,
    valued,
    amountLabel,
    ready: problems.length === 0,
    problem: started ? (problems[0] ?? null) : null,
    details,
  };
}

/** The first thing to fix, above the button it holds back. */
export function NewAccountProblem({ form }: { form: ReturnType<typeof useNewAccountForm> }) {
  if (!form.problem) return null;
  return (
    <Text variant="caption" tone="pending" testID="new-account-problem">
      {form.problem}
    </Text>
  );
}

/**
 * A bank account made by hand as the home of a statement, on a page: the
 * fields with their buttons under them.
 */
export function NewAccountForm({
  currencies,
  busy,
  onCreate,
  onCancel,
  ...options
}: NewAccountOptions & {
  currencies: readonly CurrencyCode[];
  busy: boolean;
  onCreate: (details: ManualAccountDetails) => void;
  onCancel: () => void;
}) {
  const form = useNewAccountForm(options);
  return (
    <VStack gap="md">
      <NewAccountFields form={form} currencies={currencies} />
      <NewAccountProblem form={form} />
      <HStack gap="sm">
        <Button
          label="Make this account"
          size="sm"
          disabled={!form.ready}
          loading={busy}
          onPress={() => {
            const details = form.details();
            if (details) onCreate(details);
          }}
          testID="new-account-create"
        />
        <Button label="Cancel" size="sm" variant="ghost" onPress={onCancel} />
      </HStack>
    </VStack>
  );
}

/**
 * The fields. They ask plainly whether today's balance is known: unknown is
 * saved as unknown, not as zero, and no balance is ever worked out from the
 * rows of a file.
 */
export function NewAccountFields({
  form,
  currencies,
}: {
  form: ReturnType<typeof useNewAccountForm>;
  currencies: readonly CurrencyCode[];
}) {
  const { draft, set, types, fixedCurrency, liability, valued, amountLabel } = form;
  const { name, type, subtype, currency, known, balance, balanceDate } = draft;
  const { inNetWorth, hasOpening, opening, openingDate } = draft;
  const subtypes = SUBTYPES[type] ?? [];
  const today = todayLocal();
  return (
    <Form testID="import-new-account">
      <TextField
        label="Account name"
        value={name}
        onChangeText={(t) => set({ name: t })}
        placeholder="For example NRE Savings"
        maxLength={100}
        testID="new-account-name"
      />
      <FormGroup label="Type">
        <ChipSet>
          {types.map((t) => (
            <Chip
              key={t}
              label={ACCOUNT_TYPE_LABEL[t]}
              selected={type === t}
              onPress={() => set({ type: t, subtype: null })}
              testID={`new-account-type-${t}`}
            />
          ))}
        </ChipSet>
      </FormGroup>
      {subtypes.length > 0 ? (
        <FormGroup label="Kind (optional)">
          <ChipSet>
            <Chip label="None" selected={subtype === null} onPress={() => set({ subtype: null })} />
            {subtypes.map(([value, label]) => (
              <Chip
                key={value}
                label={label}
                selected={subtype === value}
                onPress={() => set({ subtype: value })}
                testID={`new-account-subtype-${value}`}
              />
            ))}
          </ChipSet>
        </FormGroup>
      ) : null}
      <FormGroup
        label="Currency"
        note={
          fixedCurrency
            ? `${fixedCurrency}, because the rows in the file are in ${fixedCurrency}.`
            : null
        }
      >
        {fixedCurrency ? null : (
          <ChipSet>
            {currencies.map((c) => (
              <Chip
                key={c}
                label={c}
                selected={currency === c}
                onPress={() => set({ currency: c })}
                testID={`new-account-currency-${c}`}
              />
            ))}
          </ChipSet>
        )}
      </FormGroup>
      <FormGroup
        label={
          liability
            ? 'Do you know what is owed today?'
            : valued
              ? 'Do you know what it is worth today?'
              : 'Do you know the balance today?'
        }
        note={
          known === false
            ? 'The balance will show as unknown, not as zero, and the account stays out of net worth. Importing a file never works a balance out for you.'
            : null
        }
      >
        <ChipSet>
          <Chip
            label="I don't know it"
            selected={known === false}
            onPress={() => set({ known: false })}
            testID="new-account-balance-unknown"
          />
          <Chip
            label="I know it"
            selected={known === true}
            onPress={() => set({ known: true })}
            testID="new-account-balance-known"
          />
        </ChipSet>
      </FormGroup>
      {known ? (
        <>
          <VStack gap="xs">
            <HStack gap="sm" align="flex-start">
              <View style={styles.half}>
                <TextField
                  label={amountLabel}
                  value={balance}
                  onChangeText={(t) => set({ balance: t })}
                  placeholder="0.00"
                  keyboardType="numbers-and-punctuation"
                  testID="new-account-balance"
                />
              </View>
              <View style={styles.half}>
                <DateField
                  label="On this date"
                  value={balanceDate}
                  onChange={(date) => set({ balanceDate: date })}
                  max={today}
                  testID="new-account-balance-date"
                />
              </View>
            </HStack>
            {liability ? (
              <Text variant="caption" tone="muted">
                Enter what you owe as a positive number.
              </Text>
            ) : null}
          </VStack>
          <SwitchRow
            title="Count it in net worth"
            value={inNetWorth}
            onValueChange={(on) => set({ inNetWorth: on })}
            accessibilityLabel="Count this account in net worth"
            testID="new-account-net-worth"
          />
        </>
      ) : null}
      <SwitchRow
        title="Add an opening balance (optional)"
        note="A balance you know from the past. It is kept as a reading, never as income or spending."
        value={hasOpening}
        onValueChange={(on) => set({ hasOpening: on })}
        accessibilityLabel="Add an opening balance"
        testID="new-account-has-opening"
      />
      {hasOpening ? (
        <HStack gap="sm" align="flex-start">
          <View style={styles.half}>
            <TextField
              label={liability ? 'Owed then' : 'Balance then'}
              value={opening}
              onChangeText={(t) => set({ opening: t })}
              placeholder="0.00"
              keyboardType="numbers-and-punctuation"
              testID="new-account-opening"
            />
          </View>
          <View style={styles.half}>
            <DateField
              label="On this date"
              value={openingDate}
              onChange={(date) => set({ openingDate: date })}
              max={known ? balanceDate || today : today}
              testID="new-account-opening-date"
            />
          </View>
        </HStack>
      ) : null}
    </Form>
  );
}

const styles = StyleSheet.create(() => ({
  half: { flex: 1 },
}));
