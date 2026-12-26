import { useState } from 'react';
import {
  parseMoneyInput,
  SETTINGS_LIMITS,
  toMajor,
  todayLocal,
  type Account,
  type CardRewards,
  type CashBackRate,
  type Id,
} from '@manaclaude/shared';
import { BottomSheet } from '../../design/components/BottomSheet';
import { Button, IconButton } from '../../design/components/Button';
import { Card } from '../../design/components/Card';
import { TextField } from '../../design/components/Controls';
import { IconBadge } from '../../design/components/Decor';
import { Form } from '../../design/components/Form';
import { HStack, VStack } from '../../design/components/Layout';
import { FieldsToFix, SheetActions } from '../../design/components/SheetActions';
import { Text } from '../../design/components/Text';
import { haptic } from '../../design/haptics';
import { useLookups } from '../../data/selectors';
import { CategoryPicker } from '../transactions/CategoryPicker';
import { setCardRewards } from './actions';

interface RateDraft {
  categoryId: Id;
  percent: string;
  limit: string;
}

const PERCENT = /^\d{1,2}(\.\d{1,2})?$/;
/** "3%" and " 1.5 " are read as they are meant; null when it is no rate. */
export function readPercent(text: string): string | null {
  const value = text.replace('%', '').trim();
  return PERCENT.test(value) && Number(value) > 0 ? value : null;
}

/** What a card pays back: a rate for some categories, and one for everything else. */
export function CashBackSheet({
  account,
  card,
  visible,
  onClose,
}: {
  account: Account;
  card: CardRewards | undefined;
  visible: boolean;
  onClose: () => void;
}) {
  const { categoriesById } = useLookups();
  const filled = (): RateDraft[] =>
    (card?.rates ?? []).map((r) => ({
      categoryId: r.categoryId,
      percent: r.percent,
      limit: r.yearlyLimit === undefined ? '' : String(toMajor(r.yearlyLimit, account.currency)),
    }));
  const [open, setOpen] = useState(false);
  const [rates, setRates] = useState(filled);
  const [rest, setRest] = useState(card?.rest ?? '');
  const [tried, setTried] = useState(false);
  const [picking, setPicking] = useState(false);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      setRates(filled());
      setRest(card?.rest ?? '');
      setTried(false);
    }
  }
  const change = (categoryId: Id, patch: Partial<RateDraft>) =>
    setRates((list) => list.map((r) => (r.categoryId === categoryId ? { ...r, ...patch } : r)));
  const limitOf = (r: RateDraft) => {
    const text = r.limit.trim();
    return text === '' ? undefined : parseMoneyInput(text, account.currency);
  };
  const wrongLimit = (r: RateDraft) => {
    const limit = limitOf(r);
    return limit === null || (limit !== undefined && limit <= 0);
  };
  const wrongRest = rest.trim() !== '' && readPercent(rest) === null;
  const wrong = wrongRest || rates.some((r) => readPercent(r.percent) === null || wrongLimit(r));

  const save = () => {
    setTried(true);
    if (wrong) return;
    haptic('confirm');
    const next: CardRewards = {
      rates: rates.map((r): CashBackRate => {
        const limit = limitOf(r);
        return {
          categoryId: r.categoryId,
          percent: readPercent(r.percent)!,
          ...(limit ? { yearlyLimit: limit } : {}),
        };
      }),
      ...(rest.trim() === '' ? {} : { rest: readPercent(rest)! }),
      since: card?.since ?? todayLocal(),
    };
    setCardRewards(account.id, next.rates.length === 0 && !next.rest ? null : next);
    onClose();
  };

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={onClose}
        title={`Cash back on ${account.name}`}
        footer={
          <SheetActions note={<FieldsToFix show={tried && wrong} />}>
            <Button label="Save" onPress={save} fullWidth testID="cash-back-save" />
          </SheetActions>
        }
        testID="cash-back-sheet"
      >
        <Form>
          <Text variant="body" tone="muted">
            {card
              ? 'Each purchase then shows about what it earns.'
              : 'Each purchase from today on then shows about what it earns. The card’s site or its terms have the rates.'}
          </Text>
          {rates.map((r) => {
            const category = categoriesById.get(r.categoryId);
            const name = category?.name ?? 'A category';
            return (
              <Card key={r.categoryId}>
                <VStack gap="md">
                  <HStack gap="sm" justify="space-between">
                    <HStack gap="sm">
                      <IconBadge
                        icon={category?.icon ?? 'circle'}
                        color={category?.color ?? 'c12'}
                        size="sm"
                      />
                      <Text variant="bodyStrong">{name}</Text>
                    </HStack>
                    <IconButton
                      icon="x"
                      accessibilityLabel={`Remove the rate for ${name}`}
                      onPress={() =>
                        setRates((list) => list.filter((x) => x.categoryId !== r.categoryId))
                      }
                      testID={`rate-remove-${r.categoryId}`}
                    />
                  </HStack>
                  <TextField
                    label="Cash back (%)"
                    value={r.percent}
                    onChangeText={(percent) => change(r.categoryId, { percent })}
                    keyboardType="decimal-pad"
                    placeholder="3"
                    error={
                      tried && readPercent(r.percent) === null
                        ? 'Enter a rate like 3 or 1.5'
                        : undefined
                    }
                    testID={`rate-percent-${r.categoryId}`}
                  />
                  <TextField
                    label={`On the first (${account.currency} a year)`}
                    value={r.limit}
                    onChangeText={(limit) => change(r.categoryId, { limit })}
                    keyboardType="decimal-pad"
                    placeholder="No limit"
                    error={tried && wrongLimit(r) ? 'Enter an amount like 6000' : undefined}
                    testID={`rate-limit-${r.categoryId}`}
                  />
                </VStack>
              </Card>
            );
          })}
          {rates.length < SETTINGS_LIMITS.cardRates ? (
            <HStack>
              <Button
                label={rates.length === 0 ? 'Add a category' : 'Another category'}
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={() => setPicking(true)}
                testID="rate-add"
              />
            </HStack>
          ) : null}
          <TextField
            label={rates.length === 0 ? 'On everything (%)' : 'On everything else (%)'}
            value={rest}
            onChangeText={setRest}
            keyboardType="decimal-pad"
            placeholder="0"
            error={tried && wrongRest ? 'Enter a rate like 1 or 1.5' : undefined}
            testID="rate-rest"
          />
        </Form>
      </BottomSheet>
      <CategoryPicker
        visible={picking}
        onClose={() => setPicking(false)}
        kinds={['expense']}
        onPick={(c) => {
          haptic('selection');
          setPicking(false);
          setRates((list) =>
            list.some((r) => r.categoryId === c.id)
              ? list
              : [...list, { categoryId: c.id, percent: '', limit: '' }],
          );
        }}
      />
    </>
  );
}
