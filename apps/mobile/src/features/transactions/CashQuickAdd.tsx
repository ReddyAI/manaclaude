import { useMemo, useRef, useState } from 'react';
import { View, type ViewInstance } from 'react-native';
import { formatDayHeader, todayLocal, type Category, type CurrencyCode } from '@manaclaude/shared';
import { StyleSheet } from 'react-native-unistyles';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { useWide } from '../../design/components/Columns';
import { SegmentedControl, TextField } from '../../design/components/Controls';
import { DateField } from '../../design/components/DateField';
import { EmptyState, IconBadge } from '../../design/components/Decor';
import { Icon } from '../../design/components/Icon';
import { HStack, VStack } from '../../design/components/Layout';
import { PressableScale } from '../../design/components/PressableScale';
import { SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useReach } from '../../design/reach';
import { useSettings } from '../../data/settingsStore';
import { useFinance } from '../../data/store';
import { addCashTransaction } from './actions';
import {
  cashCurrencies,
  PAD_KEYS,
  PAD_LABELS,
  padAmount,
  padDisplay,
  padKeysFor,
  padReduce,
  pickCashAccount,
  quickAddCategories,
  quickAddCurrency,
  type CashDirection,
  type PadKey,
} from './cash';

/** Category tiles beside each other. */
const TILES_IN_ROW = 3;

/**
 * Cash quick-add: the + button opens a number pad first, then the category,
 * which saves it. The day, a name and a note can be left as they are. It goes
 * to the default cash account in the display currency (USD or INR; Both and
 * Native use the main currency), or the other one if you switch. It floats on Home and Transactions,
 * above the bottom bar, which leaves room for the phone's own strip. While you
 * review it is gone, so it never covers a check button. On a wide screen the
 * button is in the sidebar instead.
 */
export function CashQuickAddButton() {
  const [open, setOpen] = useState(false);
  if (useWide()) return null;
  return (
    <>
      <View style={styles.fabWrap} pointerEvents="box-none">
        <PressableScale
          onPress={() => setOpen(true)}
          pressHaptic="tap"
          accessibilityLabel="Add cash transaction"
          testID="cash-quick-add"
        >
          <View style={styles.fab}>
            <Icon name="plus" size="lg" tone="onAccent" />
          </View>
        </PressableScale>
      </View>
      <CashQuickAddSheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The same button for the wide-screen sidebar, there on every page. */
export function SidebarCashButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        label="Add cash"
        icon="plus"
        size="sm"
        variant="secondary"
        fullWidth
        accessibilityLabel="Add cash transaction"
        onPress={() => setOpen(true)}
        testID="cash-quick-add"
      />
      <CashQuickAddSheet visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function CashQuickAddSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const data = useFinance();
  const { displayCurrencyMode, primaryCurrency } = useSettings();
  const [picked, setPicked] = useState<CurrencyCode | null>(null);
  const usual = quickAddCurrency(displayCurrencyMode, primaryCurrency);
  const currency = picked ?? usual;
  const currencies = useMemo(() => cashCurrencies(data.accounts, usual), [data.accounts, usual]);
  const account = useMemo(
    () => pickCashAccount(data.accounts, currency),
    [data.accounts, currency],
  );
  const [step, setStep] = useState<'amount' | 'category'>('amount');
  const [value, setValue] = useState('');
  const [direction, setDirection] = useState<CashDirection>('expense');
  const today = todayLocal();
  const [date, setDate] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const categories = useMemo(
    () => quickAddCategories(data, direction, today),
    [data, direction, today],
  );
  const amount = padAmount(value, currency);

  const reset = () => {
    setStep('amount');
    setValue('');
    setDirection('expense');
    setPicked(null);
    setDate(null);
    setName('');
    setNote(null);
  };
  const close = () => {
    onClose();
    reset();
  };
  const press = (key: PadKey) => setValue((v) => padReduce(v, key, currency));
  const pick = (category: Category) => {
    if (!account) return;
    addCashTransaction({
      accountId: account.id,
      amount,
      direction,
      categoryId: category.id,
      date: date ?? today,
      name,
      notes: note ?? undefined,
    });
    haptic('confirm');
    close();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={step === 'amount' ? 'Add cash' : 'Pick a category'}
      footer={
        account && step === 'amount' ? (
          <SheetActions
            aside={
              note === null ? (
                <Button
                  label="Note"
                  icon="pencil"
                  size="lg"
                  variant="secondary"
                  accessibilityLabel="Add a note"
                  onPress={() => setNote('')}
                  testID="cash-note-add"
                />
              ) : null
            }
          >
            <Button
              label="Choose category"
              onPress={() => setStep('category')}
              disabled={amount <= 0}
              fullWidth
              size="lg"
              testID="cash-next"
            />
          </SheetActions>
        ) : null
      }
      testID="cash-sheet"
    >
      {!account ? (
        <EmptyState
          icon="wallet"
          title={`No ${currency} cash account`}
          message={`Add a cash account in ${currency} on the Accounts screen to log cash here.`}
        />
      ) : (
        <VStack gap="md">
          <VStack gap="xxs" align="center">
            <Text variant="caption" tone="muted">
              {`${account.name} · ${currency}`}
            </Text>
            <HStack gap="sm">
              {step === 'category' ? (
                <IconButton
                  icon="chevron-left"
                  onPress={() => setStep('amount')}
                  accessibilityLabel="Back to amount"
                  size="sm"
                  testID="cash-back"
                />
              ) : null}
              <Text
                variant="amountHero"
                numeric
                tone={direction === 'income' ? 'income' : 'default'}
                testID="cash-amount"
                adjustsFontSizeToFit
                numberOfLines={1}
              >
                {`${direction === 'income' ? '+' : ''}${padDisplay(value, currency)}`}
              </Text>
            </HStack>
            {step === 'category' ? (
              <Text variant="caption" tone="muted" align="center" testID="cash-details">
                {[formatDayHeader(date ?? today, today), name.trim(), note?.trim()]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            ) : null}
          </VStack>

          {step === 'amount' ? (
            <>
              <HStack gap="sm">
                <View style={styles.half}>
                  <SegmentedControl
                    accessibilityLabel="Money out or in"
                    value={direction}
                    onChange={setDirection}
                    options={[
                      { value: 'expense', label: 'Spent' },
                      { value: 'income', label: 'Received' },
                    ]}
                  />
                </View>
                {currencies.length > 1 ? (
                  <View style={styles.currency(currencies.length)}>
                    <SegmentedControl
                      accessibilityLabel="Wallet"
                      value={currency}
                      onChange={(c) => {
                        setPicked(c);
                        // Another currency may have no cents.
                        setValue('');
                      }}
                      options={currencies.map((c) => ({ value: c, label: c }))}
                    />
                  </View>
                ) : null}
              </HStack>
              <HStack gap="sm" align="flex-end">
                <View style={styles.half}>
                  <DateField
                    label="Date"
                    value={date ?? today}
                    onChange={setDate}
                    max={today}
                    recent
                    testID="cash-date"
                  />
                </View>
                <View style={styles.half}>
                  <TextField
                    label="What for"
                    value={name}
                    onChangeText={setName}
                    placeholder="Optional"
                    maxLength={200}
                    autoCapitalize="sentences"
                    testID="cash-name"
                  />
                </View>
              </HStack>
              {note === null ? null : (
                <TextField
                  label="Note"
                  value={note}
                  onChangeText={setNote}
                  maxLength={2000}
                  autoFocus={note === ''}
                  testID="cash-note"
                />
              )}
              <NumberPad
                shown={padDisplay(value, currency)}
                keysFor={(text) => padKeysFor(value, text, currency)}
                onKey={press}
              />
            </>
          ) : (
            <View style={styles.grid}>
              {categories.map((c) => (
                <PressableScale
                  key={c.id}
                  onPress={() => pick(c)}
                  pressHaptic="selection"
                  accessibilityLabel={c.name}
                  testID={`cash-category-${c.id}`}
                  containerStyle={styles.tile}
                  reach={{ saves: true }}
                >
                  <View style={styles.categoryTile}>
                    <IconBadge icon={c.icon} color={c.color} />
                    <Text variant="caption" align="center" numberOfLines={2}>
                      {c.name}
                    </Text>
                  </View>
                </PressableScale>
              ))}
              {/* Blanks, so that the tiles of a short last row are as wide as the ones above. */}
              {Array.from(
                { length: (TILES_IN_ROW - (categories.length % TILES_IN_ROW)) % TILES_IN_ROW },
                (_, i) => (
                  <View key={i} style={styles.tile} />
                ),
              )}
            </View>
          )}
        </VStack>
      )}
    </BottomSheet>
  );
}

function NumberPad({
  shown,
  keysFor,
  onKey,
}: {
  /** The amount so far. */
  shown: string;
  /** The keys, by their labels, that turn it into another amount. */
  keysFor: (text: string) => string[];
  onKey: (key: PadKey) => void;
}) {
  const pad = useRef<ViewInstance>(null);
  useReach(pad, () => ({
    kind: 'field',
    id: 'cash-pad',
    label: 'Amount',
    value: shown,
    keys: keysFor,
  }));
  return (
    <View style={styles.pad} accessibilityLabel="Number pad" ref={pad}>
      {PAD_KEYS.map((row, r) => (
        <View key={r} style={styles.padRow}>
          {row.map((key) => (
            <PressableScale
              key={key}
              onPress={() => onKey(key)}
              pressHaptic="selection"
              accessibilityLabel={PAD_LABELS[key] ?? key}
              testID={`pad-${key}`}
              containerStyle={styles.cell}
            >
              <View style={styles.padKey}>
                {key === 'back' ? (
                  <Icon name="backspace" size="md" tone="muted" />
                ) : (
                  <Text variant="amountLarge" numeric>
                    {key}
                  </Text>
                )}
              </View>
            </PressableScale>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  fabWrap: {
    position: 'absolute',
    right: theme.space.lg,
    bottom: theme.space.lg,
  },
  half: { flex: 1, minWidth: 0 },
  currency: (choices: number) => ({ width: (theme.size.currencySwitchWidth / 2) * choices }),
  fab: {
    width: theme.size.buttonLg,
    height: theme.size.buttonLg,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.accent,
    boxShadow: `0px ${theme.layout.shadowOffsetY}px ${theme.layout.shadowRadius}px ${theme.colors.overlay}`,
  },
  pad: { gap: theme.space.sm },
  padRow: { flexDirection: 'row', gap: theme.space.sm },
  cell: { flex: 1 },
  // Three to a row: a little under a third each, then the room left over is shared.
  tile: { flexBasis: '30%', flexGrow: 1 },
  padKey: {
    height: theme.size.buttonLg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.surfaceSunken,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm },
  categoryTile: {
    minHeight: theme.size.rowHeight + theme.size.avatarMd,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space.xs,
    padding: theme.space.sm,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.surfaceSunken,
  },
}));
